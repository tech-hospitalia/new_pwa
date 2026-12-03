/**
 * D-24 clinical-owner release acceptance, task 1: the record (plan: docs/superpowers/plans/2026-12-02-release-acceptance.md).
 * Append-only, tenant-scoped, writable only by a clinical supervisor of the tenant. Synthetic data only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
const B = SEED.tenantB;
const tag = `it-${Date.now().toString(36)}`;
let S: Awaited<ReturnType<typeof startStack>>;

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  // Append-only for every application role; the test cleans up as the table owner with the guard briefly disabled.
  await S.admin.query(`ALTER TABLE app.release_acceptances DISABLE TRIGGER release_acceptances_append_only`);
  await S.admin.query(`DELETE FROM app.release_acceptances WHERE release_id LIKE 'it-%'`);
  await S.admin.query(`ALTER TABLE app.release_acceptances ENABLE TRIGGER release_acceptances_append_only`);
  await S.stop();
});

const licence = async () =>
  (
    await S.admin.query<{ id: string; reference: string }>(
      `SELECT id, reference FROM app.provider_credentials WHERE tenant_id = $1 AND provider_id = $2 AND status = 'verified'`,
      [A.id, SEED.providers.aSupervisor],
    )
  ).rows[0]!;

const insertAs = async (userId: string, releaseId: string) => {
  const c = await licence();
  return S.db.withTenant({ tenantId: A.id, userId }, (tx) =>
    tx.query(
      `INSERT INTO app.release_acceptances (tenant_id, release_id, accepted_by, credential_id, licence_reference, statement_version)
       VALUES ($1, $2, $3, $4, $5, 'v1') RETURNING id`,
      [A.id, releaseId, userId, c.id, c.reference],
    ),
  );
};

describe('D-24 release acceptance record', () => {
  it('the seed has a synthetic clinical supervisor with a clinician profile and a verified, in-date licence', async () => {
    const r = await S.admin.query(
      `SELECT 1 FROM app.memberships m JOIN app.providers p ON p.tenant_id = m.tenant_id AND p.user_id = m.user_id
       JOIN app.provider_credentials c ON c.tenant_id = p.tenant_id AND c.provider_id = p.id
       WHERE m.tenant_id = $1 AND m.user_id = $2 AND m.role = 'clinical_supervisor' AND m.status = 'active' AND p.id = $3
         AND c.status = 'verified' AND c.valid_from <= current_date AND (c.valid_until IS NULL OR c.valid_until >= current_date)`,
      [A.id, SEED.users.supervisorA.id, SEED.providers.aSupervisor],
    );
    expect(r.rowCount).toBe(1);
  });

  it('a clinical supervisor of the tenant can record an acceptance; one per tenant and release', async () => {
    const r = await insertAs(SEED.users.supervisorA.id, `${tag}-a`);
    expect(r.rowCount).toBe(1);
    await expect(insertAs(SEED.users.supervisorA.id, `${tag}-a`)).rejects.toThrow(/duplicate key|unique/);
  });

  it('tenant admins, clinicians and patients cannot record an acceptance (RLS)', async () => {
    for (const u of [SEED.users.adminA.id, SEED.users.providerA.id, SEED.users.patientA.id]) {
      await expect(insertAs(u, `${tag}-denied`)).rejects.toThrow(/row-level security|permission denied/);
    }
  });

  it('an acceptance can never be changed or deleted, by the application or by the table owner', async () => {
    await insertAs(SEED.users.supervisorA.id, `${tag}-frozen`);
    const asApp = (sql: string) => S.db.withTenant({ tenantId: A.id, userId: SEED.users.supervisorA.id }, (tx) => tx.query(sql, [`${tag}-frozen`]));
    await expect(asApp(`UPDATE app.release_acceptances SET statement_version = 'v2' WHERE release_id = $1`)).rejects.toThrow(/permission denied/);
    await expect(asApp(`DELETE FROM app.release_acceptances WHERE release_id = $1`)).rejects.toThrow(/permission denied/);
    await expect(S.admin.query(`UPDATE app.release_acceptances SET statement_version = 'v2' WHERE release_id = $1`, [`${tag}-frozen`])).rejects.toThrow(/append-only/);
    await expect(S.admin.query(`DELETE FROM app.release_acceptances WHERE release_id = $1`, [`${tag}-frozen`])).rejects.toThrow(/append-only/);
  });

  it('acceptances are readable by the tenant’s admins and supervisors only, never by another tenant', async () => {
    await insertAs(SEED.users.supervisorA.id, `${tag}-read`);
    const read = (tenantId: string, userId: string) =>
      S.db.withTenant({ tenantId, userId }, (tx) => tx.query(`SELECT release_id FROM app.release_acceptances WHERE release_id = $1`, [`${tag}-read`]));
    expect((await read(A.id, SEED.users.adminA.id)).rowCount).toBe(1);
    expect((await read(A.id, SEED.users.supervisorA.id)).rowCount).toBe(1);
    expect((await read(A.id, SEED.users.patientA.id)).rowCount).toBe(0);
    expect((await read(B.id, SEED.users.adminB.id)).rowCount).toBe(0);
  });
});

/**
 * Task 2: the API. The release under review comes from configuration supplied by the pipeline (RELEASE_ID, RELEASE_MANIFEST),
 * never from the browser. Step-up: accepting requires a sign-in within the last 10 minutes (every sign-in forces a fresh login).
 */
describe('D-24 release acceptance API', () => {
  const releaseId = `${tag}-1.0.0+abc1234`;
  let R: Awaited<ReturnType<typeof startStack>>;
  const manifest = `${process.env.TMPDIR ?? '/tmp'}/hl-release-${tag}.json`;

  beforeAll(async () => {
    const fs = await import('node:fs/promises');
    await fs.writeFile(
      manifest,
      JSON.stringify({
        summary: { ar: 'إصدار تجريبي: البحث عن المرضى والفروع', en: 'Synthetic release: patient search and branches' },
        blockers: [{ id: 'R-25', title: { ar: 'مراجعة قانونية معلقة', en: 'Counsel review pending' } }],
      }),
    );
    R = await startStack({ env: { RELEASE_ID: releaseId, RELEASE_MANIFEST: manifest } });
  });
  afterAll(async () => {
    await R.stop();
  });

  const supervisor = () => R.as(A.id, SEED.users.supervisorA.id, A.adminHost);
  const accept = (who: Awaited<ReturnType<typeof supervisor>>, body: Record<string, unknown> = { releaseId, statementVersion: 'v1' }) =>
    who.post('/api/v1/admin/release/accept', body);

  it('a clinical supervisor sees the release, its blockers and their own licence status, and may accept', async () => {
    const r = await (await supervisor()).get('/api/v1/admin/release');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toContain('no-store');
    expect(r.body).toMatchObject({
      release: { id: releaseId, summary: { en: expect.stringContaining('patient search') }, blockers: [{ id: 'R-25' }] },
      acceptance: null,
      licence: { status: 'verified', validUntil: expect.any(String) },
      canAccept: true,
    });
  });

  it('a tenant admin sees the release read-only and cannot accept; other roles cannot see it', async () => {
    const admin = await R.as(A.id, SEED.users.adminA.id, A.adminHost);
    const r = await admin.get('/api/v1/admin/release');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ canAccept: false, blockedBy: 'ROLE', licence: null });
    expect((await accept(admin)).body.error.code).toBe('FORBIDDEN');
    const clinician = await R.as(A.id, SEED.users.providerA.id, A.adminHost);
    expect((await clinician.get('/api/v1/admin/release')).status).toBe(403);
    expect((await accept(clinician)).body.error.code).toBe('FORBIDDEN');
  });

  it('an acceptance for a release other than the one under review is refused', async () => {
    expect((await accept(await supervisor(), { releaseId: `${tag}-0.9.0+old0000`, statementVersion: 'v1' })).body.error.code).toBe('RELEASE_MISMATCH');
  });

  it('a sign-in older than 10 minutes must be renewed before accepting (step-up)', async () => {
    const s = await supervisor();
    await R.admin.query(`UPDATE app.sessions SET created_at = now() - interval '11 minutes' WHERE id = $1`, [s.sessionId]);
    expect((await accept(s)).body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await s.get('/api/v1/admin/release')).body).toMatchObject({ canAccept: false, blockedBy: 'STEP_UP' });
  });

  it('an expired or unverified licence cannot accept', async () => {
    const c = await licence();
    await R.admin.query(`UPDATE app.provider_credentials SET valid_until = current_date - 1 WHERE id = $1`, [c.id]);
    try {
      const s = await supervisor();
      expect((await s.get('/api/v1/admin/release')).body).toMatchObject({ canAccept: false, blockedBy: 'LICENCE' });
      expect((await accept(s)).body.error.code).toBe('LICENCE_NOT_VALID');
    } finally {
      await R.admin.query(`UPDATE app.provider_credentials SET valid_until = current_date + 365 WHERE id = $1`, [c.id]);
    }
  });

  it('accepting records who, which licence and which statement; it is audited and cannot be repeated', async () => {
    const s = await supervisor();
    const r = await accept(s);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ releaseId, statementVersion: 'v1', acceptedAt: expect.any(String) });
    const row = await R.admin.query(`SELECT accepted_by, licence_reference FROM app.release_acceptances WHERE tenant_id = $1 AND release_id = $2`, [A.id, releaseId]);
    expect(row.rows).toEqual([{ accepted_by: SEED.users.supervisorA.id, licence_reference: 'SYN-LEAD-0001' }]);
    const audit = await R.admin.query(
      `SELECT result, purpose FROM app.audit_events WHERE tenant_id = $1 AND action = 'release.accept' AND resource_id = $2 ORDER BY id DESC LIMIT 1`,
      [A.id, releaseId],
    );
    expect(audit.rows[0]).toMatchObject({ result: 'allowed', purpose: 'clinical_release_signoff' });
    expect((await accept(s)).body.error.code).toBe('CONFLICT');
    const after = await s.get('/api/v1/admin/release');
    expect(after.body).toMatchObject({ canAccept: false, blockedBy: 'ALREADY_ACCEPTED', acceptance: { releaseId, statementVersion: 'v1' } });
    // Another tenant sees nothing of tenant A's acceptance.
    const adminB = await R.as(B.id, SEED.users.adminB.id, B.adminHost);
    expect((await adminB.get('/api/v1/admin/release')).body.acceptance).toBeNull();
  });

  it('without a configured release there is nothing to accept', async () => {
    const plain = await startStack();
    try {
      const s = await plain.as(A.id, SEED.users.supervisorA.id, A.adminHost);
      expect((await s.get('/api/v1/admin/release')).body).toMatchObject({ release: null, canAccept: false, blockedBy: 'NO_RELEASE' });
      expect((await s.post('/api/v1/admin/release/accept', { releaseId, statementVersion: 'v1' })).body.error.code).toBe('RELEASE_MISMATCH');
    } finally {
      await plain.stop();
    }
  });
});
