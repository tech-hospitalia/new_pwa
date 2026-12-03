/**
 * D-47 (D-43 (b), advisor decision): a release acceptance also gates PWA updates. The patient app asks the API — on its own tenant
 * host, without a session — whether its installed app may update to the release under review; the answer is yes only when that
 * tenant's clinical owner has accepted that release. Nothing else is disclosed. With no release under review there is nothing to gate.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const RELEASE = `it-gate-${Date.now().toString(36)}`;
let gated: Awaited<ReturnType<typeof startStack>>;
let open: Awaited<ReturnType<typeof startStack>>;

beforeAll(async () => {
  gated = await startStack({ env: { RELEASE_ID: RELEASE } });
  open = await startStack();
});
afterAll(async () => {
  await gated.stop();
  await open.stop();
});

const status = (S: typeof gated, host: string) => S.call('GET', '/api/v1/release/status', { host });

describe('D-47: release acceptance gates PWA updates', () => {
  it('holds the update while the tenant has not accepted the release, without a session and without detail', async () => {
    const r = await status(gated, SEED.tenantA.host);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ updateAllowed: false });
    expect(r.headers['cache-control']).toContain('no-store');
  });

  it('allows it once that tenant’s clinical owner has accepted — and only for that tenant', async () => {
    const cred = await gated.admin.query<{ id: string; reference: string }>(
      `SELECT id, reference FROM app.provider_credentials WHERE provider_id = $1 AND credential_type = 'medical_license'`,
      [SEED.providers.aSupervisor],
    );
    await gated.admin.query(
      `INSERT INTO app.release_acceptances (tenant_id, release_id, accepted_by, credential_id, licence_reference, statement_version)
       VALUES ($1, $2, $3, $4, $5, 'v1')`,
      [SEED.tenantA.id, RELEASE, SEED.users.supervisorA.id, cred.rows[0]!.id, cred.rows[0]!.reference],
    );
    expect((await status(gated, SEED.tenantA.host)).body).toEqual({ updateAllowed: true });
    expect((await status(gated, SEED.tenantB.host)).body).toEqual({ updateAllowed: false });
  });

  it('gates nothing when no release is under review', async () => {
    expect((await status(open, SEED.tenantA.host)).body).toEqual({ updateAllowed: true });
  });

  it('an unknown host gets no answer', async () => {
    expect((await status(gated, 'unknown-tenant.localhost:3000')).status).not.toBe(200);
  });
});
