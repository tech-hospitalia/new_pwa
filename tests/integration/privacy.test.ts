/**
 * Phase 4 Task 6 — F10 data-subject requests and retention. Export contains only the requester's own data and only
 * clinical content already released to them; erasure is a tracked request (execution is a counsel-gated manual step);
 * retention purges only operational data past its window, run by the worker identity.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;

beforeAll(async () => {
  S = await startStack();
  await S.admin.query(`DELETE FROM app.privacy_requests WHERE user_id = ANY($1)`, [[SEED.users.patientA.id, SEED.users.patientA2.id]]);
});
afterAll(async () => {
  await S.stop();
});

async function encounterFor(released: boolean, note: string) {
  const b = await S.admin.query<{ id: string }>(
    `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency, cancellation_hours, created_by)
     VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '30 minutes', 'completed', 0, 0, 'EGP', 24, $6) RETURNING id`,
    [A.id, SEED.patients.patientA.id, SEED.providers.aDoctor, SEED.services.aConsult, new Date(Date.UTC(2020, 0, 1) + Math.floor(Math.random() * 1e6) * 60_000), SEED.users.patientA.id],
  );
  await S.admin.query(
    `INSERT INTO app.encounters (tenant_id, booking_id, patient_id, provider_id, author_user_id, note, status, signed_at, signed_by, released_at, released_by)
     VALUES ($1, $2, $3, $4, $5, $6, 'signed', now(), $5, $7, $8)`,
    [A.id, b.rows[0]!.id, SEED.patients.patientA.id, SEED.providers.aDoctor, SEED.users.providerA.id, note, released ? new Date() : null, released ? SEED.users.providerA.id : null],
  );
}

describe('F10 data export', () => {
  it('returns only the requester\'s own data, released clinical summaries only, as a no-store attachment; audited', async () => {
    await encounterFor(true, 'Synthetic released summary for export.');
    await encounterFor(false, 'Synthetic UNRELEASED note must not export.');
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const r = await p.get('/api/v1/patients/me/export');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['content-disposition']).toMatch(/^attachment; filename="my-data-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(Object.keys(r.body).sort()).toEqual(['appointments', 'consents', 'exportedAt', 'notificationPreferences', 'notifications', 'privacyRequests', 'profile', 'visitSummaries']);
    expect(r.body.profile).toMatchObject({ givenName: expect.any(String) });
    const text = JSON.stringify(r.body);
    expect(text).toContain('Synthetic released summary for export.');
    expect(text).not.toContain('UNRELEASED');
    expect(text).not.toMatch(/aaaa1004|Patient-A2|bbbb1001|token|secretref/);
    const audit = await S.admin.query(`SELECT 1 FROM app.audit_events WHERE action = 'privacy.export' AND actor_user_id = $1`, [SEED.users.patientA.id]);
    expect(audit.rowCount).toBeGreaterThan(0);
  });

  it('is patient-host only; admins and other tenants cannot export someone else\'s data', async () => {
    expect((await (await S.as(A.id, SEED.users.adminA.id, A.adminHost)).get('/api/v1/patients/me/export')).status).toBe(404);
    const b = await (await S.as(B.id, SEED.users.patientB.id, B.host)).get('/api/v1/patients/me/export');
    expect(JSON.stringify(b.body)).not.toContain('Synthetic released summary for export.');
  });
});

describe('F10 erasure requests', () => {
  it('patient files one open request at a time; admin acknowledges and closes with a fixed resolution; all audited', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const c = await p.post('/api/v1/patients/me/erasure-requests', {});
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ kind: 'erasure', status: 'received' });
    const dup = await p.post('/api/v1/patients/me/erasure-requests', {});
    expect([dup.status, dup.body.error.code]).toEqual([409, 'CONFLICT']);
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const list = await admin.get('/api/v1/admin/privacy-requests');
    const item = list.body.items.find((x: { id: string }) => x.id === c.body.id);
    expect(item).toMatchObject({ status: 'received', patient: { givenName: expect.any(String) } });
    expect(JSON.stringify(list.body)).not.toMatch(/note|summary|headache/i);
    const ack = await admin.post(`/api/v1/admin/privacy-requests/${c.body.id}/acknowledge`, {});
    expect(ack.body.status).toBe('acknowledged');
    const close = await admin.post(`/api/v1/admin/privacy-requests/${c.body.id}/close`, { resolution: 'completed_with_retention_exceptions' });
    expect(close.body).toMatchObject({ status: 'closed', resolution: 'completed_with_retention_exceptions' });
    expect((await admin.post(`/api/v1/admin/privacy-requests/${c.body.id}/close`, { resolution: 'completed' })).body.error.code).toBe('INVALID_TRANSITION');
    expect((await admin.post(`/api/v1/admin/privacy-requests/${c.body.id}/close`, { resolution: 'free text' })).status).toBe(422);
    const mine = await p.get('/api/v1/patients/me/erasure-requests');
    expect(mine.body.items[0]).toMatchObject({ id: c.body.id, status: 'closed' });
    const audit = await S.admin.query(`SELECT action FROM app.audit_events WHERE resource_id = $1 ORDER BY id`, [c.body.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(['privacy.erasure_request', 'privacy.acknowledge', 'privacy.close']);
  });

  it('other tenants\' admins cannot see or act on requests; patients cannot change status directly', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const c = await p.post('/api/v1/patients/me/erasure-requests', {});
    const bAdmin = await S.as(B.id, SEED.users.adminB.id, B.adminHost);
    expect((await bAdmin.get('/api/v1/admin/privacy-requests')).body.items.map((x: { id: string }) => x.id)).not.toContain(c.body.id);
    expect((await bAdmin.post(`/api/v1/admin/privacy-requests/${c.body.id}/acknowledge`, {})).status).toBe(404);
    const r = await S.db.withTenant({ tenantId: A.id, userId: SEED.users.patientA2.id }, (tx) =>
      tx.query(`UPDATE app.privacy_requests SET status = 'closed' WHERE id = $1`, [c.body.id]),
    ).catch((e: Error) => e);
    expect(String(r instanceof Error ? r.message : (r as { rowCount: number }).rowCount)).toMatch(/permission denied|^0$/);
  });
});

describe('F10 retention job', () => {
  it('worker purges expired sessions and stale idempotency keys only; request role cannot run it', async () => {
    const old = await S.admin.query<{ id: string }>(
      `INSERT INTO app.sessions (tenant_id, user_id, token_hash, csrf_token_hash, expires_at, surface) VALUES ($1, $2, $3, 'x', now() - interval '2 days', 'patient') RETURNING id`,
      [A.id, SEED.users.patientA.id, `it-old-${Date.now()}`],
    );
    const live = await S.admin.query<{ id: string }>(
      `INSERT INTO app.sessions (tenant_id, user_id, token_hash, csrf_token_hash, expires_at, surface) VALUES ($1, $2, $3, 'x', now() + interval '1 hour', 'patient') RETURNING id`,
      [A.id, SEED.users.patientA.id, `it-live-${Date.now()}`],
    );
    await S.admin.query(
      `INSERT INTO app.idempotency_keys (tenant_id, actor_user_id, operation, idem_key, request_hash, status_code, response, created_at)
       VALUES ($1, $2, 'it.retention', $3, 'h', 200, '{}', now() - interval '3 days')`,
      [A.id, SEED.users.patientA.id, `it-ret-${Date.now()}`],
    );
    await expect(S.db.withoutTenant((tx) => tx.query('SELECT * FROM app.retention_purge()'))).rejects.toThrow(/permission denied/);
    const r = await S.workerDb.withoutTenant((tx) => tx.query<{ sessions: number; idempotency_keys: number }>('SELECT * FROM app.retention_purge()'));
    expect(r.rows[0]!.sessions).toBeGreaterThanOrEqual(1);
    expect(r.rows[0]!.idempotency_keys).toBeGreaterThanOrEqual(1);
    expect((await S.admin.query('SELECT 1 FROM app.sessions WHERE id = $1', [old.rows[0]!.id])).rowCount).toBe(0);
    expect((await S.admin.query('SELECT 1 FROM app.sessions WHERE id = $1', [live.rows[0]!.id])).rowCount).toBe(1);
  });
});
