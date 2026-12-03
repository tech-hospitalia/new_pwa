/**
 * D-24 task 4: `pnpm release:gate <release-id>` — the deployment pipeline's check that every active tenant's clinical owner has
 * accepted the release. Read-only; it never deploys. Synthetic tenants only.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { releaseGate } from '../../apps/api/src/db/release-gate.js';
import { SEED } from '../../apps/api/src/db/seed.js';
import { testEnv } from './env.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
const B = SEED.tenantB;
const releaseId = `it-gate-${Date.now().toString(36)}`;
let S: Awaited<ReturnType<typeof startStack>>;
const run = promisify(execFile);

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.admin.query(`ALTER TABLE app.release_acceptances DISABLE TRIGGER USER`);
  await S.admin.query(`DELETE FROM app.release_acceptances WHERE release_id LIKE 'it-gate-%'`);
  await S.admin.query(`ALTER TABLE app.release_acceptances ENABLE TRIGGER USER`);
  await S.stop();
});

/** Records an acceptance as the table owner (the API path is covered in release-acceptance.test.ts). */
async function acceptFor(tenantId: string, providerId: string, userId: string) {
  const c = await S.admin.query<{ id: string; reference: string }>(
    `SELECT id, reference FROM app.provider_credentials WHERE tenant_id = $1 AND provider_id = $2 AND status = 'verified'`,
    [tenantId, providerId],
  );
  await S.admin.query(
    `INSERT INTO app.release_acceptances (tenant_id, release_id, accepted_by, credential_id, licence_reference, statement_version) VALUES ($1,$2,$3,$4,$5,'v1')`,
    [tenantId, releaseId, userId, c.rows[0]!.id, c.rows[0]!.reference],
  );
}

/** The pipeline's interface, `pnpm release:gate <id>`, from the repository root (it preserves the exit codes 0/1/2). */
const cli = (id: string) =>
  run('pnpm', ['release:gate', id], { env: { ...process.env, MIGRATION_DATABASE_URL: testEnv().migratorUrl } }).then(
    (r) => ({ code: 0, out: r.stdout }),
    (e: { code: number; stdout: string; stderr: string }) => ({ code: e.code, out: `${e.stdout}${e.stderr}` }),
  );

describe('D-24 release gate', () => {
  it('fails while any active tenant has not accepted, naming the tenants that are missing', async () => {
    const none = await releaseGate(testEnv().migratorUrl, releaseId);
    expect(none.ok).toBe(false);
    expect(none.missing.map((t) => t.slug).sort()).toEqual([A.slug, B.slug].sort());
    await acceptFor(A.id, SEED.providers.aSupervisor, SEED.users.supervisorA.id);
    const half = await releaseGate(testEnv().migratorUrl, releaseId);
    expect(half).toMatchObject({ ok: false, missing: [{ slug: B.slug }] });
  });

  it('passes once every active tenant has accepted; a suspended tenant is not waited for', async () => {
    await S.admin.query(`UPDATE app.tenants SET status = 'suspended' WHERE id = $1`, [B.id]);
    try {
      expect(await releaseGate(testEnv().migratorUrl, releaseId)).toMatchObject({ ok: true, missing: [] });
    } finally {
      await S.admin.query(`UPDATE app.tenants SET status = 'active' WHERE id = $1`, [B.id]);
    }
    await acceptFor(B.id, SEED.providers.bDoctor, SEED.users.adminB.id);
    expect(await releaseGate(testEnv().migratorUrl, releaseId)).toMatchObject({ ok: true, missing: [] });
  });

  it('the command exits non-zero until accepted, and rejects a malformed release id', async () => {
    const missing = await cli(`it-gate-never-${Date.now().toString(36)}`);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain(A.slug);
    expect((await cli(releaseId)).code).toBe(0);
    expect((await cli('bad id; drop')).code).toBe(2);
  });
});
