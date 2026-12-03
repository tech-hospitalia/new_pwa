/**
 * Phase 4 Task 2 — F01 tenant configuration: drafts, preview data, publish, rollback (CLAUDE.md §4: structured, versioned,
 * validated config; publish/preview/rollback with audit and contrast checks; no arbitrary CSS/HTML/JS).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
const admin = () => S.as(A.id, SEED.users.adminA.id, A.adminHost);

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  // Restore the seeded published branding for later suites (new version copied from version 1).
  const a = await admin();
  const cfg = (await a.get('/api/v1/admin/config')).body;
  const v1 = cfg.versions.find((v: { version: number }) => v.version === 1);
  if (cfg.published.version !== 1) await a.post(`/api/v1/admin/config/versions/${v1.id}/rollback`, { expectedPublishedVersion: cfg.published.version });
  await S.stop();
});

async function newDraft() {
  const a = await admin();
  const d = await a.post('/api/v1/admin/config/drafts', {});
  expect(d.status).toBe(201);
  return { a, d: d.body };
}

describe('F01 configuration versions', () => {
  it('admin reads the published version and history; patient host and other roles cannot', async () => {
    const r = await (await admin()).get('/api/v1/admin/config');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.published).toMatchObject({ status: 'published' });
    expect(JSON.stringify(r.body)).not.toMatch(/secretref:\/\//); // secret references never leave the server
    const patient = await S.as(A.id, SEED.users.patientA.id, A.host);
    expect((await patient.get('/api/v1/admin/config')).status).toBe(404);
    const provider = await S.as(A.id, SEED.users.providerA.id, A.adminHost);
    expect((await provider.get('/api/v1/admin/config')).status).toBe(403);
  });

  it('a draft copies the published content, is editable with revision checks, and is invisible to patients until published', async () => {
    const { a, d } = await newDraft();
    expect(d).toMatchObject({ status: 'draft', revision: 1 });
    const branding = { ...d.branding, displayName: { ar: 'مستشفى تجريبي جديد', en: 'Hospitalia Demo Renamed' } };
    const u = await a.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: 1, branding, features: d.features });
    expect(u.body).toMatchObject({ revision: 2, contrast: [] });
    const stale = await a.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: 1, branding, features: d.features });
    expect(stale.body.error.code).toBe('STALE_VERSION');
    const pub = await S.call('GET', '/api/v1/tenants/current', { host: A.host });
    expect(JSON.stringify(pub.body)).not.toContain('Hospitalia Demo Renamed');
  });

  it('rejects arbitrary CSS, unknown keys and secret references from the client', async () => {
    const { a, d } = await newDraft();
    for (const bad of [
      { ...d.branding, colors: { ...d.branding.colors, primary: 'red;background:url(x)' } },
      { ...d.branding, customCss: 'body{}' },
      { ...d.branding, logoAssetKey: 'https://evil.example/logo.png' },
    ]) {
      expect((await a.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: d.revision, branding: bad, features: d.features })).status).toBe(422);
    }
    expect((await a.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: d.revision, branding: d.branding, features: d.features, secretRefs: { x: 'secretref://a' } })).status).toBe(422);
  });

  it('publishing is blocked when text contrast is below 4.5:1', async () => {
    const { a, d } = await newDraft();
    const low = { ...d.branding, colors: { ...d.branding.colors, text: '#AAAAAA', surface: '#FFFFFF' } };
    const u = await a.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: d.revision, branding: low, features: d.features });
    expect(u.body.contrast.map((c: { pair: string }) => c.pair)).toContain('text/surface');
    const cur = (await a.get('/api/v1/admin/config')).body.published.version;
    const p = await a.post(`/api/v1/admin/config/drafts/${d.id}/publish`, { expectedPublishedVersion: cur });
    expect([p.status, p.body.error.code]).toEqual([422, 'VALIDATION_FAILED']);
  });

  it('publish takes effect on the patient host; blocked integrations stay off even if enabled; audited', async () => {
    const { a, d } = await newDraft();
    const branding = { ...d.branding, displayName: { ar: 'هوسبيتاليا المنشورة', en: 'Hospitalia Published Test' } };
    const features = { ...d.features, telemedicine: true, payments: true };
    const u = await a.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: d.revision, branding, features });
    const cur = (await a.get('/api/v1/admin/config')).body.published.version;
    const p = await a.post(`/api/v1/admin/config/drafts/${d.id}/publish`, { expectedPublishedVersion: cur });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ status: 'published', version: u.body.version });
    const pub = await S.call('GET', '/api/v1/tenants/current', { host: A.host });
    expect(pub.body.tenant.branding.displayName.en).toBe('Hospitalia Published Test');
    expect(pub.body.tenant.features).toMatchObject({ telemedicine: false, payments: false });
    const audit = await S.admin.query(`SELECT 1 FROM app.audit_events WHERE action = 'config.publish' AND resource_id = $1 AND result = 'allowed'`, [d.id]);
    expect(audit.rowCount).toBe(1);
    // Published and archived versions are immutable even for their author.
    const edit = await a.put(`/api/v1/admin/config/drafts/${d.id}`, { revision: u.body.revision, branding: d.branding, features: d.features });
    expect(edit.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('concurrent publishes of two drafts: exactly one wins, the other gets STALE_VERSION', async () => {
    const one = await newDraft();
    const two = await newDraft();
    const cur = (await one.a.get('/api/v1/admin/config')).body.published.version;
    const [r1, r2] = await Promise.all([
      one.a.post(`/api/v1/admin/config/drafts/${one.d.id}/publish`, { expectedPublishedVersion: cur }),
      two.a.post(`/api/v1/admin/config/drafts/${two.d.id}/publish`, { expectedPublishedVersion: cur }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const published = await S.admin.query(`SELECT count(*)::int AS n FROM app.tenant_config_versions WHERE tenant_id = $1 AND status = 'published'`, [A.id]);
    expect(published.rows[0].n).toBe(1);
  });

  it('rollback republishes an earlier version as a new version; history is kept', async () => {
    const a = await admin();
    const before = (await a.get('/api/v1/admin/config')).body;
    const v1 = before.versions.find((v: { version: number }) => v.version === 1);
    const r = await a.post(`/api/v1/admin/config/versions/${v1.id}/rollback`, { expectedPublishedVersion: before.published.version });
    expect(r.status).toBe(200);
    expect(r.body.version).toBeGreaterThan(before.published.version);
    expect(r.body.status).toBe('published');
    expect(r.body.branding).toEqual(v1.branding);
    const after = (await a.get('/api/v1/admin/config')).body;
    expect(after.versions.length).toBe(before.versions.length + 1);
  });

  it('tenant A admin cannot touch tenant B configuration (404, B unchanged)', async () => {
    const b = await S.as(B.id, SEED.users.adminB.id, B.adminHost);
    const bCfg = (await b.get('/api/v1/admin/config')).body;
    const a = await admin();
    const cur = (await a.get('/api/v1/admin/config')).body.published.version;
    for (const r of [
      await a.post(`/api/v1/admin/config/versions/${bCfg.published.id}/rollback`, { expectedPublishedVersion: cur }),
      await a.post(`/api/v1/admin/config/drafts/${bCfg.published.id}/publish`, { expectedPublishedVersion: cur }),
      await a.put(`/api/v1/admin/config/drafts/${bCfg.published.id}`, { revision: 1, branding: bCfg.published.branding, features: {} }),
    ]) {
      expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
    }
    expect((await b.get('/api/v1/admin/config')).body.published).toEqual(bCfg.published);
  });

  it('runtime role cannot publish directly or edit a published row (RLS + trigger)', async () => {
    const pubId = (await (await admin()).get('/api/v1/admin/config')).body.published.id;
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.adminA.id }, (tx) => tx.query(`UPDATE app.tenant_config_versions SET status = 'archived' WHERE id = $1`, [pubId])),
    ).rejects.toThrow(/permission denied|immutable/);
    const patientSees = await S.db.withTenant({ tenantId: A.id, userId: SEED.users.patientA.id }, (tx) =>
      tx.query(`SELECT 1 FROM app.tenant_config_versions WHERE tenant_id = $1 AND status <> 'published'`, [A.id]));
    expect(patientSees.rowCount).toBe(0);
  });
});
