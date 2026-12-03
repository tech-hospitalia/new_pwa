/**
 * Architecture revision 2026-12-02, batch 1 (ADR-0013, ADR-0016, ADR-0017 in docs/decisions). Each test names its review finding.
 * Synthetic data only.
 */
import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
let S: Awaited<ReturnType<typeof startStack>>;

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.admin.query(`DELETE FROM app.auth_requests WHERE return_to = '/arch-rev'`);
  await S.admin.query(`ALTER TABLE app.release_acceptances DISABLE TRIGGER USER`);
  await S.admin.query(`DELETE FROM app.release_acceptances WHERE release_id LIKE 'it-arch-%'`);
  await S.admin.query(`ALTER TABLE app.release_acceptances ENABLE TRIGGER USER`);
  await S.stop();
});

describe('E-1: the sign-in callback only completes in the browser that started it (login CSRF)', () => {
  /** A pending sign-in, as /auth/login leaves it (the integration stack has no identity provider to start a real one). */
  async function pending(): Promise<string> {
    const state = randomBytes(16).toString('base64url');
    await S.admin.query(
      `INSERT INTO app.auth_requests (tenant_id, state_hash, nonce, code_verifier, redirect_uri, return_to, expires_at)
       VALUES ($1, $2, 'n', 'v', $3, '/arch-rev', now() + interval '10 minutes')`,
      [A.id, sha(state), `http://${A.host}/api/v1/auth/callback`],
    );
    return state;
  }
  const consumed = async (state: string) =>
    (await S.admin.query<{ consumed_at: Date | null }>(`SELECT consumed_at FROM app.auth_requests WHERE state_hash = $1`, [sha(state)])).rows[0]!.consumed_at !== null;

  it('without the binding cookie the callback is refused and the pending sign-in stays usable for its own browser', async () => {
    const state = await pending();
    const r = await S.call('GET', `/api/v1/auth/callback?state=${state}&code=x`, { host: A.host });
    expect([r.status, r.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(await consumed(state)).toBe(false);
    const audit = await S.admin.query(`SELECT purpose FROM app.audit_events WHERE tenant_id = $1 AND action = 'auth.callback' ORDER BY id DESC LIMIT 1`, [A.id]);
    expect(audit.rows[0]).toMatchObject({ purpose: 'state_not_bound' });
  });

  it('a binding cookie from another sign-in is refused', async () => {
    const state = await pending();
    const r = await S.call('GET', `/api/v1/auth/callback?state=${state}&code=x`, { host: A.host, cookie: `hl_oidc=${await pending()}` });
    expect(r.status).toBe(401);
    expect(await consumed(state)).toBe(false);
  });

  it('with the matching cookie the binding passes and the sign-in is consumed (the code exchange then decides)', async () => {
    const state = await pending();
    await S.call('GET', `/api/v1/auth/callback?state=${state}&code=x`, { host: A.host, cookie: `hl_oidc=${state}` });
    expect(await consumed(state)).toBe(true);
  });
});

describe('E-10: sign-out clears only this tenant host', () => {
  it('Clear-Site-Data names cache and storage but not "cookies" (which would reach sibling hosts of the same site)', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const out = await p.post('/api/v1/auth/logout');
    expect(out.status).toBe(204);
    expect(out.headers['clear-site-data']).toBe('"cache", "storage"');
    expect(String(out.headers['set-cookie'])).toMatch(/hl_sid=;/);
  });
});

describe('D-1: the audit chain head is found through the index, not a scan of the whole table', () => {
  it('the trigger uses an indexable tenant condition', async () => {
    const src = (await S.admin.query<{ d: string }>(`SELECT pg_get_functiondef('app.audit_chain_link()'::regprocedure) AS d`)).rows[0]!.d;
    expect(src).not.toMatch(/IS NOT DISTINCT FROM/i);
    expect(src).toMatch(/tenant_id = NEW\.tenant_id/);
    expect(src).toMatch(/tenant_id IS NULL/);
  });

  it('that lookup is a backward index scan with no sort', async () => {
    await S.admin.query('ANALYZE app.audit_events');
    const plan = (
      await S.admin.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT chain_seq, hash FROM app.audit_events WHERE tenant_id = $1 AND chain_seq IS NOT NULL ORDER BY chain_seq DESC LIMIT 1`,
        [A.id],
      )
    ).rows
      .map((r) => r['QUERY PLAN'])
      .join('\n');
    expect(plan).toMatch(/Index Scan Backward using audit_events_chain/);
    expect(plan).not.toMatch(/Sort/);
  });
});

describe('D-8: a release acceptance must cite the acceptor’s own verified, in-date licence (database check)', () => {
  const insertAs = (credentialId: string, reference: string, releaseId: string) =>
    S.db.withTenant({ tenantId: A.id, userId: SEED.users.supervisorA.id }, (tx) =>
      tx.query(
        `INSERT INTO app.release_acceptances (tenant_id, release_id, accepted_by, credential_id, licence_reference, statement_version)
         VALUES ($1, $2, $3, $4, $5, 'v1')`,
        [A.id, releaseId, SEED.users.supervisorA.id, credentialId, reference],
      ),
    );
  const credentialOf = async (providerId: string) =>
    (await S.admin.query<{ id: string; reference: string }>(`SELECT id, reference FROM app.provider_credentials WHERE provider_id = $1 AND status = 'verified'`, [providerId])).rows[0]!;

  it('another clinician’s licence is refused', async () => {
    const other = await credentialOf(SEED.providers.aDoctor);
    await expect(insertAs(other.id, other.reference, 'it-arch-other')).rejects.toThrow(/row-level security/);
  });

  it('a licence reference that does not match the credential is refused; the true one is accepted', async () => {
    const own = await credentialOf(SEED.providers.aSupervisor);
    await expect(insertAs(own.id, 'SYN-FORGED', 'it-arch-ref')).rejects.toThrow(/row-level security/);
    expect((await insertAs(own.id, own.reference, 'it-arch-ok')).rowCount).toBe(1);
  });
});

describe('D-11: indexes for the hot and growing tables', () => {
  it('exist', async () => {
    const r = await S.admin.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname = 'app'`);
    const names = r.rows.map((x) => x.indexname);
    for (const n of ['bookings_tenant_starts', 'booking_status_events_booking', 'availability_rules_provider', 'sessions_expires', 'idempotency_keys_created'])
      expect(names, n).toContain(n);
  });
});
