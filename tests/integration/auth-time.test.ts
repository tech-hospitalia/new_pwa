/**
 * V-02: step-up (D-24/D-39) is decided by when the person last authenticated at the IdP (the ID token's auth_time, stored on the
 * session), not merely when the session row was created. Sessions without a reported auth_time fall back to their creation time.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
let S: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => {
  S = await startStack({ env: { RELEASE_ID: `it-v02-${Date.now().toString(36)}` } });
});
afterAll(async () => {
  await S.stop();
});

async function supervisorSession() {
  const a = await S.as(A.id, SEED.users.supervisorA.id, A.adminHost);
  const id = (await S.admin.query<{ id: string }>(`SELECT id FROM app.sessions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [SEED.users.supervisorA.id])).rows[0]!.id;
  return { a, id };
}

describe('V-02: step-up uses the IdP authentication time', () => {
  it('a new session whose IdP authentication is 11 minutes old must step up', async () => {
    const { a, id } = await supervisorSession();
    await S.admin.query(`UPDATE app.sessions SET authenticated_at = now() - interval '11 minutes' WHERE id = $1`, [id]);
    expect((await a.get('/api/v1/admin/release')).body.blockedBy).toBe('STEP_UP');
  });

  it('with a recent IdP authentication it may accept', async () => {
    const { a, id } = await supervisorSession();
    await S.admin.query(`UPDATE app.sessions SET authenticated_at = now() - interval '1 minute' WHERE id = $1`, [id]);
    const r = (await a.get('/api/v1/admin/release')).body;
    expect(r.blockedBy).toBeUndefined();
    expect(r.canAccept).toBe(true);
  });

  it('without a recorded IdP authentication time the session start decides, as before', async () => {
    const { a, id } = await supervisorSession();
    await S.admin.query(`UPDATE app.sessions SET authenticated_at = NULL, created_at = now() - interval '11 minutes' WHERE id = $1`, [id]);
    expect((await a.get('/api/v1/admin/release')).body.blockedBy).toBe('STEP_UP');
  });
});
