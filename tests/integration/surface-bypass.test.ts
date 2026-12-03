/** Regression for security review finding (HIGH): case/trailing-slash path variants must not bypass surface routing. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

let S: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => { S = await startStack(); });
afterAll(async () => { await S.stop(); });

describe('surface routing cannot be bypassed with path variants', () => {
  it('admin API variants on the patient host are not reachable', async () => {
    const admin = await S.as(SEED.tenantA.id, SEED.users.adminA.id, SEED.tenantA.host);
    for (const p of ['/api/v1/ADMIN/members', '/api/v1/Admin/metrics', '/api/v1/admin/members/', '/API/V1/admin/members', '/api/v1//admin/members']) {
      const r = await admin.get(p);
      expect([p, r.status]).toEqual([p, 404]);
    }
  });
  it('provider API variants on the patient host are not reachable', async () => {
    const prov = await S.as(SEED.tenantA.id, SEED.users.providerA.id, SEED.tenantA.host);
    for (const p of ['/api/v1/PROVIDER/schedule?from=2026-01-01', '/api/v1/Provider/schedule?from=2026-01-01']) {
      expect([p, (await prov.get(p)).status]).toEqual([p, 404]);
    }
  });
  it('patient API variants on the admin host are not reachable', async () => {
    const a = await S.as(SEED.tenantA.id, SEED.users.patientA.id, SEED.tenantA.adminHost);
    expect((await a.get('/api/v1/Appointments')).status).toBe(404);
  });
});
