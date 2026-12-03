/**
 * Phase 4 Task 3 — F01 domain verification (CLAUDE.md §4: verify domain ownership before activation; reject unknown or
 * unverified domains; no tenant enumeration). DNS is a fake resolver; only SHA-256 of the token is stored.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
const dns = new Map<string, string[][]>();
const uniq = () => `it-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

beforeAll(async () => {
  S = await startStack({ dnsTxt: async (name) => dns.get(name) ?? [] });
});
afterAll(async () => {
  // QA-10: remove the domains this file claimed, so later files that list a tenant's domains see only the seed.
  await S.admin.query(`DELETE FROM app.tenant_domains WHERE hostname LIKE 'it-%'`);
  await S.stop();
});

const admin = () => S.as(A.id, SEED.users.adminA.id, A.adminHost);

describe('F01 domain verification', () => {
  it('claim → pending (does not resolve) → TXT published → verified → resolves to this tenant and surface', async () => {
    const a = await admin();
    const host = `${uniq()}.clinic.example.test`;
    const c = await a.post('/api/v1/admin/domains', { hostname: host.toUpperCase(), surface: 'patient' });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ hostname: host, surface: 'patient', status: 'pending', txt: { name: `_hl-verify.${host}` } });
    expect(c.body.txt.value).toMatch(/^hl-verify=[A-Za-z0-9_-]{43}$/);
    const stored = await S.admin.query<{ verification_token_hash: string }>('SELECT verification_token_hash FROM app.tenant_domains WHERE hostname = $1', [host]);
    expect(stored.rows[0]!.verification_token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.rows[0]!.verification_token_hash).not.toContain(c.body.txt.value.slice(10));
    expect((await S.call('GET', '/api/v1/tenants/current', { host })).status).toBe(404);

    expect((await a.post(`/api/v1/admin/domains/${c.body.id}/verify`, {})).body).toMatchObject({ status: 'pending', verified: false });
    dns.set(`_hl-verify.${host}`, [['unrelated'], [c.body.txt.value]]);
    const v = await a.post(`/api/v1/admin/domains/${c.body.id}/verify`, {});
    expect(v.body).toMatchObject({ status: 'verified', verified: true });
    const cur = await S.call('GET', '/api/v1/tenants/current', { host });
    expect(cur.status).toBe(200);
    expect(cur.body.tenant.slug).toBe(A.slug);
    expect((await a.get('/api/v1/admin/domains')).body.items.map((d: { hostname: string }) => d.hostname)).toContain(host);
    expect(JSON.stringify((await a.get('/api/v1/admin/domains')).body)).not.toMatch(/hl-verify=|token/i);
  });

  it('a wrong or stale token never verifies; audit records attempts', async () => {
    const a = await admin();
    const host = `${uniq()}.example.test`;
    const c = await a.post('/api/v1/admin/domains', { hostname: host, surface: 'patient' });
    dns.set(`_hl-verify.${host}`, [['hl-verify=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']]);
    expect((await a.post(`/api/v1/admin/domains/${c.body.id}/verify`, {})).body.verified).toBe(false);
    const audit = await S.admin.query(`SELECT result FROM app.audit_events WHERE action = 'domain.verify' AND resource_id = $1`, [c.body.id]);
    expect(audit.rows.map((r) => r.result)).toEqual(['denied']);
  });

  it('a hostname used by another tenant gives a generic CONFLICT (no tenant disclosed); invalid hostnames 422', async () => {
    const a = await admin();
    const r = await a.post('/api/v1/admin/domains', { hostname: B.host, surface: 'patient' });
    expect([r.status, r.body.error.code]).toEqual([409, 'CONFLICT']);
    expect(JSON.stringify(r.body)).not.toMatch(/saudi|0b0b/i);
    for (const hostname of ['127.0.0.1', 'localhost', 'a b.example', 'https://x.example', 'x'.repeat(260), 'nodot']) {
      expect((await a.post('/api/v1/admin/domains', { hostname, surface: 'patient' })).status).toBe(422);
    }
  });

  it('tenant B admin cannot verify or revoke tenant A domains; providers and patients cannot manage domains', async () => {
    const a = await admin();
    const c = await a.post('/api/v1/admin/domains', { hostname: `${uniq()}.example.test`, surface: 'provider' });
    const b = await S.as(B.id, SEED.users.adminB.id, B.adminHost);
    expect((await b.post(`/api/v1/admin/domains/${c.body.id}/verify`, {})).status).toBe(404);
    expect((await b.post(`/api/v1/admin/domains/${c.body.id}/revoke`, {})).status).toBe(404);
    expect((await (await S.as(A.id, SEED.users.providerA.id, A.adminHost)).get('/api/v1/admin/domains')).status).toBe(403);
  });

  it('revoking a verified non-primary domain stops resolution immediately; primary domains cannot be revoked', async () => {
    const a = await admin();
    const host = `${uniq()}.example.test`;
    const c = await a.post('/api/v1/admin/domains', { hostname: host, surface: 'patient' });
    dns.set(`_hl-verify.${host}`, [[c.body.txt.value]]);
    await a.post(`/api/v1/admin/domains/${c.body.id}/verify`, {});
    expect((await S.call('GET', '/api/v1/tenants/current', { host })).status).toBe(200);
    expect((await a.post(`/api/v1/admin/domains/${c.body.id}/revoke`, {})).body.status).toBe('revoked');
    expect((await S.call('GET', '/api/v1/tenants/current', { host })).status).toBe(404);
    const primary = (await a.get('/api/v1/admin/domains')).body.items.find((d: { isPrimary: boolean; surface: string }) => d.isPrimary && d.surface === 'admin');
    const r = await a.post(`/api/v1/admin/domains/${primary.id}/revoke`, {});
    expect([r.status, r.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);
  });

  it('runtime role cannot mark a domain verified directly', async () => {
    const id = (await S.admin.query<{ id: string }>(`SELECT id FROM app.tenant_domains WHERE hostname = $1`, [A.pendingHost])).rows[0]!.id;
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.adminA.id }, (tx) => tx.query(`UPDATE app.tenant_domains SET status = 'verified', verified_at = now() WHERE id = $1`, [id])),
    ).rejects.toThrow(/permission denied/);
  });
});
