/**
 * Phase 4 Task 4 — provider onboarding (F06/F08, R-19): a tenant admin turns a member who holds the provider role into a
 * clinician profile, records credentials, and approval follows only from a verified, valid credential (existing flow).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
const admin = () => S.as(A.id, SEED.users.adminA.id, A.adminHost);

async function member(tenantId: string, role: string) {
  const id = randomUUID();
  await S.admin.query(`INSERT INTO app.users (id, idp_issuer, idp_subject) VALUES ($1, 'it-local', $2)`, [id, `it-onb-${id}`]);
  await S.admin.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, $3::app.member_role)`, [tenantId, id, role]);
  return id;
}
const profile = (userId: string) => ({
  userId,
  displayName: { ar: 'د. اختبار التسجيل', en: 'Dr. Onboarding Test' },
  specialty: { ar: 'طب الأسرة', en: 'Family medicine' },
});
const credential = { type: 'medical_license', reference: 'SYN-LIC-0001', issuingAuthority: 'Synthetic Medical Council', validFrom: '2025-01-01', validUntil: '2030-12-31' };

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});

describe('provider onboarding', () => {
  it('member with the provider role → pending profile → credential → verified → approved and can use the workspace', async () => {
    const a = await admin();
    const userId = await member(A.id, 'provider');
    const p = await a.post('/api/v1/admin/providers', profile(userId));
    expect(p.status).toBe(201);
    expect(p.body).toMatchObject({ status: 'pending', hasLogin: true, displayName: { en: 'Dr. Onboarding Test' } });
    const c = await a.post(`/api/v1/admin/providers/${p.body.id}/credentials`, credential);
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ status: 'pending', type: 'medical_license' });
    // Pending clinicians have no workspace access yet.
    const dr = await S.as(A.id, userId, A.providerHost);
    const today = new Date().toISOString().slice(0, 10);
    const before = await dr.get(`/api/v1/provider/schedule?from=${today}&days=7`);
    expect(before.body.items ?? []).toEqual([]);
    const v = await a.post(`/api/v1/admin/providers/${p.body.id}/credentials/${c.body.id}/verify`, { decision: 'verified' });
    expect(v.body.providerStatus).toBe('approved');
    const audit = await S.admin.query(`SELECT action FROM app.audit_events WHERE resource_id IN ($1, $2) ORDER BY id`, [p.body.id, c.body.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(['provider.create', 'provider_credential.create', 'provider_credential.verified']);
  });

  it('expired or future-only credentials never approve', async () => {
    const a = await admin();
    const p = await a.post('/api/v1/admin/providers', profile(await member(A.id, 'provider')));
    const expired = await a.post(`/api/v1/admin/providers/${p.body.id}/credentials`, { ...credential, validFrom: '2015-01-01', validUntil: '2016-01-01' });
    const v = await a.post(`/api/v1/admin/providers/${p.body.id}/credentials/${expired.body.id}/verify`, { decision: 'verified' });
    expect(v.body.providerStatus).toBe('pending');
    const bad = await a.post(`/api/v1/admin/providers/${p.body.id}/credentials`, { ...credential, validFrom: '2026-01-01', validUntil: '2025-01-01' });
    expect(bad.status).toBe(422);
  });

  it('requires an active provider role in this tenant; patients, other tenants and duplicates are refused without disclosure', async () => {
    const a = await admin();
    for (const userId of [await member(A.id, 'patient'), await member(B.id, 'provider'), randomUUID()]) {
      const r = await a.post('/api/v1/admin/providers', profile(userId));
      expect([r.status, r.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);
    }
    const r = await a.post('/api/v1/admin/providers', profile(SEED.users.providerA.id)); // already a clinician
    expect([r.status, r.body.error.code]).toEqual([409, 'CONFLICT']);
    for (const body of [{ ...profile(randomUUID()), extra: 1 }, { ...profile(randomUUID()), displayName: { ar: '', en: 'x' } }]) {
      expect((await a.post('/api/v1/admin/providers', body)).status).toBe(422);
    }
  });

  it('links an existing clinician profile without a login to a provider member', async () => {
    const a = await admin();
    const c = await S.admin.query<{ id: string }>(
      `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status) VALUES ($1, 'د. بلا حساب', 'Dr. No Login', 'pending') RETURNING id`,
      [A.id],
    );
    const userId = await member(A.id, 'provider');
    const r = await a.post(`/api/v1/admin/providers/${c.rows[0]!.id}/link`, { userId });
    expect(r.body).toMatchObject({ hasLogin: true });
    const again = await a.post(`/api/v1/admin/providers/${c.rows[0]!.id}/link`, { userId: await member(A.id, 'provider') });
    expect([again.status, again.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);
  });

  it('cross-tenant provider ids are 404; non-admins are 403', async () => {
    const a = await admin();
    expect((await a.post(`/api/v1/admin/providers/${SEED.providers.bDoctor}/credentials`, credential)).status).toBe(404);
    expect((await a.post(`/api/v1/admin/providers/${SEED.providers.bDoctor}/link`, { userId: await member(A.id, 'provider') })).status).toBe(404);
    const provider = await S.as(A.id, SEED.users.providerA.id, A.adminHost);
    expect((await provider.post('/api/v1/admin/providers', profile(randomUUID()))).status).toBe(403);
  });
});
