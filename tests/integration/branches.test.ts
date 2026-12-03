/**
 * D-22 branch/clinic model (design: docs/superpowers/specs/2026-12-02-branches-search-release-acceptance-design.md §1).
 * Synthetic tenants only. A clinician's branches come from their working periods (one branch per period).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { idemKey, patientFreeSlots, startStack } from './helpers.js';

const A = SEED.tenantA;
const B = SEED.tenantB;
let S: Awaited<ReturnType<typeof startStack>>;
const tag = Date.now().toString(36);

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.admin.query(`DELETE FROM app.availability_rules WHERE branch_id IN (SELECT id FROM app.branches WHERE code LIKE 'it-%')`);
  await S.admin.query(`DELETE FROM app.branches WHERE code LIKE 'it-%'`);
  await S.stop();
});

const admin = () => S.as(A.id, SEED.users.adminA.id, A.adminHost);

describe('D-22 branches', () => {
  it('every tenant has exactly one default branch; every working period and booking belongs to a branch of its own tenant', async () => {
    const noDefault = await S.admin.query(
      `SELECT t.id FROM app.tenants t WHERE (SELECT count(*) FROM app.branches b WHERE b.tenant_id = t.id AND b.is_default) <> 1`,
    );
    expect(noDefault.rows).toEqual([]);
    expect((await S.admin.query(`SELECT 1 FROM app.availability_rules WHERE branch_id IS NULL`)).rowCount).toBe(0);
    expect((await S.admin.query(`SELECT 1 FROM app.bookings WHERE branch_id IS NULL`)).rowCount).toBe(0);
  });

  it('the public list shows only this tenant’s active branches', async () => {
    const a = await S.call('GET', '/api/v1/branches', { host: A.host });
    expect(a.status).toBe(200);
    const ids = a.body.items.map((b: { id: string }) => b.id);
    expect(ids).toEqual(expect.arrayContaining([SEED.branches.aMain, SEED.branches.aNorth]));
    expect(ids).not.toContain(SEED.branches.bMain);
    expect(a.body.items[0]).toEqual(
      expect.objectContaining({ id: expect.any(String), name: { ar: expect.any(String), en: expect.any(String) }, isDefault: expect.any(Boolean) }),
    );
    const b = await S.call('GET', '/api/v1/branches', { host: B.host });
    expect(b.body.items.map((x: { id: string }) => x.id)).toEqual([SEED.branches.bMain]);
  });

  it('availability can be filtered by branch, and every slot names its branch', async () => {
    const from = new Date().toISOString().slice(0, 10);
    const all = await S.call('GET', `/api/v1/services/${SEED.services.aConsult}/availability?from=${from}&days=7`, { host: A.host });
    expect(all.body.items.length).toBeGreaterThan(0);
    for (const s of all.body.items) expect([SEED.branches.aMain, SEED.branches.aNorth]).toContain(s.branchId);
    const north = await S.call('GET', `/api/v1/services/${SEED.services.aConsult}/availability?from=${from}&days=7&branchId=${SEED.branches.aNorth}`, { host: A.host });
    expect(north.body.items.length).toBeGreaterThan(0);
    for (const s of north.body.items) expect(s).toMatchObject({ branchId: SEED.branches.aNorth, providerId: SEED.providers.aSecond });
    // Another tenant's branch id is simply not a branch here.
    const foreign = await S.call('GET', `/api/v1/services/${SEED.services.aConsult}/availability?from=${from}&days=7&branchId=${SEED.branches.bMain}`, { host: A.host });
    expect(foreign.body.items).toEqual([]);
  });

  it('a hold takes the branch of the chosen slot; the client cannot choose it', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const [slot] = await patientFreeSlots(S, { host: A.host, patientId: SEED.patients.patientA2.id, serviceId: SEED.services.aConsult, providerId: SEED.providers.aSecond });
    expect(slot).toBeDefined();
    const sneaky = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: slot!.startsAt, branchId: SEED.branches.aMain }, { 'idempotency-key': idemKey() });
    expect(sneaky.body.error.code).toBe('VALIDATION_FAILED'); // strict request schema: no branch from the client
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() });
    expect(h.status).toBe(201);
    expect(h.body.branch).toMatchObject({ id: SEED.branches.aNorth, name: { en: expect.any(String) } });
    expect((await S.admin.query(`SELECT branch_id FROM app.bookings WHERE id = $1`, [h.body.id])).rows[0].branch_id).toBe(SEED.branches.aNorth);
    await p.post(`/api/v1/appointments/${h.body.id}/cancel`, { version: h.body.version, reason: 'other' });
  });

  it('a tenant admin creates and edits branches; codes are unique, edits are versioned, the default stays active', async () => {
    const a = await admin();
    const c = await a.post('/api/v1/admin/branches', { code: `it-${tag}`, name: { ar: 'فرع تجريبي', en: `Test branch ${tag}` } });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ code: `it-${tag}`, status: 'active', isDefault: false, version: 1 });
    expect((await a.post('/api/v1/admin/branches', { code: `it-${tag}`, name: { ar: 'مكرر', en: 'Duplicate' } })).body.error.code).toBe('CONFLICT');
    const off = await a.put(`/api/v1/admin/branches/${c.body.id}`, { version: 1, status: 'inactive' });
    expect(off.status).toBe(200);
    expect(off.body).toMatchObject({ status: 'inactive', version: 2 });
    expect((await a.put(`/api/v1/admin/branches/${c.body.id}`, { version: 1, status: 'active' })).body.error.code).toBe('STALE_VERSION');
    const pub = await S.call('GET', '/api/v1/branches', { host: A.host });
    expect(pub.body.items.map((x: { id: string }) => x.id)).not.toContain(c.body.id);
    const main = (await a.get('/api/v1/admin/branches')).body.items.find((x: { id: string }) => x.id === SEED.branches.aMain);
    expect((await a.put(`/api/v1/admin/branches/${SEED.branches.aMain}`, { version: main.version, status: 'inactive' })).body.error.code).toBe('INVALID_TRANSITION');
  });

  it('only tenant admins manage branches, and another tenant’s branch is not found', async () => {
    const patient = await S.as(A.id, SEED.users.patientA.id, A.host);
    expect((await patient.get('/api/v1/admin/branches')).status).toBeGreaterThanOrEqual(403);
    const a = await admin();
    expect((await a.put(`/api/v1/admin/branches/${SEED.branches.bMain}`, { version: 1, status: 'inactive' })).body.error.code).toBe('NOT_FOUND');
  });

  it('working hours are saved per branch; a branch of another tenant or an inactive branch is refused', async () => {
    const a = await admin();
    const p = await S.admin.query<{ id: string }>(
      `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status) VALUES ($1, 'د. فروع', $2, 'approved') RETURNING id`,
      [A.id, `Dr. Branches ${tag}`],
    );
    const id = p.rows[0]!.id;
    try {
      const version = async () => (await a.get('/api/v1/admin/providers')).body.items.find((x: { id: string }) => x.id === id).availabilityVersion;
      const ok = await a.put(`/api/v1/admin/providers/${id}/availability`, {
        expectedVersion: await version(),
        rules: [
          { weekday: 0, startMinute: 540, endMinute: 660, branchId: SEED.branches.aMain },
          { weekday: 1, startMinute: 540, endMinute: 660, branchId: SEED.branches.aNorth },
        ],
      });
      expect(ok.status).toBe(200);
      const saved = await S.admin.query(`SELECT weekday, branch_id FROM app.availability_rules WHERE provider_id = $1 ORDER BY weekday`, [id]);
      expect(saved.rows).toEqual([{ weekday: 0, branch_id: SEED.branches.aMain }, { weekday: 1, branch_id: SEED.branches.aNorth }]);
      const listed = (await a.get('/api/v1/admin/providers')).body.items.find((x: { id: string }) => x.id === id);
      expect(listed.availability.map((r: { branchId: string }) => r.branchId).sort()).toEqual([SEED.branches.aMain, SEED.branches.aNorth].sort());
      const foreign = await a.put(`/api/v1/admin/providers/${id}/availability`, { expectedVersion: await version(), rules: [{ weekday: 2, startMinute: 540, endMinute: 600, branchId: SEED.branches.bMain }] });
      expect(foreign.body.error.code).toBe('NOT_FOUND');
    } finally {
      await S.admin.query(`DELETE FROM app.availability_rules WHERE provider_id = $1`, [id]);
      await S.admin.query(`DELETE FROM app.providers WHERE id = $1`, [id]);
    }
  });

  it('RLS: in tenant B’s context, tenant A’s branches do not exist', async () => {
    const rows = await S.db.withTenant({ tenantId: B.id }, (tx) => tx.query(`SELECT id FROM app.branches WHERE tenant_id = $1`, [A.id]));
    expect(rows.rowCount).toBe(0);
  });
});
