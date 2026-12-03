/**
 * Legacy-parity remediation (docs/traceability/10-prioritized-gap-register.md), API part:
 * - GAP-02 / LEG-PROF-002: patient edits own profile (names, preferred language) with optimistic concurrency; audited.
 * - GAP-03 / LEG-NOTIF-001/002: patient marks own in-app notification read; someone else's id → 404, unchanged.
 * - GAP-04: /tenants/current reports home services off while the integration is blocked, even if a tenant enables it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
let original: { givenName: string; familyName: string; preferredLocale: string } | null = null;

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  if (original) {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const me = (await p.get('/api/v1/me')).body;
    await p.patch('/api/v1/patients/me', { ...original, version: me.patient.version });
  }
  await S.stop();
});

describe('GAP-02 patient profile edit (LEG-PROF-002)', () => {
  it('updates own names and language, bumps the version, rejects stale writes, audits; no one else is affected', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const before = (await p.get('/api/v1/me')).body.patient;
    original = { givenName: before.givenName, familyName: before.familyName, preferredLocale: before.preferredLocale };
    expect(before.version).toEqual(expect.any(Number));
    const r = await p.patch('/api/v1/patients/me', { givenName: 'مريض', familyName: 'تجريبي معدل', preferredLocale: 'ar', version: before.version });
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toMatchObject({ givenName: 'مريض', familyName: 'تجريبي معدل', preferredLocale: 'ar', version: before.version + 1 });
    const stale = await p.patch('/api/v1/patients/me', { givenName: 'x', familyName: 'y', preferredLocale: 'en', version: before.version });
    expect([stale.status, stale.body.error.code]).toEqual([409, 'STALE_VERSION']);
    const audit = await S.admin.query(`SELECT 1 FROM app.audit_events WHERE action = 'patient.update' AND actor_user_id = $1`, [SEED.users.patientA2.id]);
    expect(audit.rowCount).toBeGreaterThan(0);
    const other = (await (await S.as(A.id, SEED.users.patientA.id, A.host)).get('/api/v1/me')).body.patient;
    expect(other.familyName).not.toBe('تجريبي معدل');
  });

  it('validates input strictly and needs a patient profile and the patient surface', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const v = (await p.get('/api/v1/me')).body.patient.version;
    for (const body of [
      { givenName: '', familyName: 'x', preferredLocale: 'ar', version: v },
      { givenName: 'x'.repeat(101), familyName: 'x', preferredLocale: 'ar', version: v },
      { givenName: 'x', familyName: 'y', preferredLocale: 'fr', version: v },
      { givenName: 'x', familyName: 'y', preferredLocale: 'ar', version: v, userId: SEED.users.patientA.id },
    ]) {
      expect((await p.patch('/api/v1/patients/me', body)).status).toBe(422);
    }
    const clinician = await S.as(A.id, SEED.users.providerA.id, A.host);
    expect((await clinician.patch('/api/v1/patients/me', { givenName: 'x', familyName: 'y', preferredLocale: 'ar', version: 1 })).status).toBe(403);
    expect((await (await S.as(A.id, SEED.users.adminA.id, A.adminHost)).patch('/api/v1/patients/me', {})).status).toBe(404);
  });
});

describe('GAP-03 mark notification read (LEG-NOTIF-001/002)', () => {
  it('own notification becomes read; another patient\'s notification id is 404 and stays unread', async () => {
    const mk = async (userId: string) =>
      (
        await S.admin.query<{ id: string }>(
          `INSERT INTO app.notifications (tenant_id, user_id, template_key, channel, status, dedupe_key) VALUES ($1, $2, 'booking.confirmed', 'in_app', 'delivered', $3) RETURNING id`,
          [A.id, userId, `it-gap03-${Date.now()}-${Math.random()}`],
        )
      ).rows[0]!.id;
    const mine = await mk(SEED.users.patientA.id);
    const theirs = await mk(SEED.users.patientA2.id);
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    expect((await p.post(`/api/v1/notifications/${mine}/read`)).status).toBe(204);
    expect((await S.admin.query('SELECT read_at FROM app.notifications WHERE id = $1', [mine])).rows[0].read_at).not.toBeNull();
    const r = await p.post(`/api/v1/notifications/${theirs}/read`);
    expect([r.status, r.body?.error?.code]).toEqual([404, 'NOT_FOUND']);
    expect((await S.admin.query('SELECT read_at FROM app.notifications WHERE id = $1', [theirs])).rows[0].read_at).toBeNull();
  });
});

describe('GAP-04 effective features are consistent', () => {
  it('home services stay off in /tenants/current while blocked, even when the published config enables them', async () => {
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const cfg = (await admin.get('/api/v1/admin/config')).body;
    const d = (await admin.post('/api/v1/admin/config/drafts', {})).body;
    await admin.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: d.revision, branding: d.branding, features: { ...d.features, homeServices: true } });
    const pub = await admin.post(`/api/v1/admin/config/drafts/${d.id}/publish`, { expectedPublishedVersion: cfg.published.version });
    expect(pub.status).toBe(200); // if publish failed nothing changed, so there is nothing to roll back
    try {
      const cur = await S.call('GET', '/api/v1/tenants/current', { host: A.host });
      expect(cur.body.tenant.features.homeServices).toBe(false);
    } finally {
      await admin.post(`/api/v1/admin/config/versions/${cfg.published.id}/rollback`, { expectedPublishedVersion: pub.body.version });
    }
  });
});

describe('GAP-01 review fixes: working hours API (concurrency, overlap)', () => {
  const pid = SEED.providers.aPending;
  const list = async (a: Awaited<ReturnType<Stack['as']>>) =>
    ((await a.get('/api/v1/admin/providers')).body.items as { id: string; availabilityVersion: string; availability: unknown[] }[]).find((p) => p.id === pid)!;

  it('rejects overlapping periods on the same day and periods out of range', async () => {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const v = (await list(a)).availabilityVersion;
    for (const rules of [
      [{ weekday: 1, startMinute: 540, endMinute: 720 }, { weekday: 1, startMinute: 700, endMinute: 800 }],
      [{ weekday: 7, startMinute: 540, endMinute: 600 }],
    ]) {
      expect((await a.put(`/api/v1/admin/providers/${pid}/availability`, { rules, expectedVersion: v })).status).toBe(422);
    }
  });

  it('a second admin saving from a stale view gets STALE_VERSION and nothing is overwritten', async () => {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const v0 = (await list(a)).availabilityVersion;
    expect(v0).toMatch(/^[0-9a-f]{16,}$/);
    const first = await a.put(`/api/v1/admin/providers/${pid}/availability`, { rules: [{ weekday: 2, startMinute: 540, endMinute: 600 }], expectedVersion: v0 });
    expect(first.status).toBe(200);
    const stale = await a.put(`/api/v1/admin/providers/${pid}/availability`, { rules: [], expectedVersion: v0 });
    expect([stale.status, stale.body.error.code]).toEqual([409, 'STALE_VERSION']);
    const after = await list(a);
    // Listing also carries each rule's validity dates (so the form can refuse rules it cannot represent).
    expect(after.availability).toHaveLength(1);
    expect(after.availability[0]).toMatchObject({ weekday: 2, startMinute: 540, endMinute: 600, validUntil: null });
    expect(after.availabilityVersion).not.toBe(v0);
    expect((await a.put(`/api/v1/admin/providers/${pid}/availability`, { rules: [] })).status).toBe(422); // version required
  });
});
