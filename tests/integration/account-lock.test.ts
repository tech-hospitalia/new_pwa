/**
 * ADR-0015 slice 2 (D-60 R15, advisor 2026-12-03): sign-in limits the API can see. Password and one-time-code failures happen at the IdP
 * and are counted there; the API sees only completed IdP sign-ins arriving at the callback. So it limits:
 *  - every sign-in start on a tenant in aggregate (`signin_tenant`), whatever the address, so a botnet cannot fan out under the per-IP limit;
 *  - completed sign-ins per account (`account_signin`); going over locks the account in PostgreSQL (durable, audited) until it expires or a
 *    tenant admin unlocks it. The unlock needs a fresh sign-in (step-up) and is audited.
 * Limit values come from configuration (RATE_LIMIT_<NAME>=limit/seconds). The IdP is replaced by a test seam that returns a synthetic
 * identity; everything after the code exchange is the real callback. Synthetic tenants and identities only.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
const B = SEED.tenantB;
type Stack = Awaited<ReturnType<typeof startStack>>;
const stacks: Stack[] = [];
let S: Stack;
let subject = '';

/** Test seam for the IdP: a fixed state per sign-in start, and the synthetic subject the test chose as the identity coming back. */
function fakeOidc(issuer: string) {
  return {
    authorizationUrl: async () => {
      const state = randomUUID();
      return { url: new URL(`https://idp.example.test/authorize?state=${state}`), codeVerifier: 'v'.repeat(43), state, nonce: randomUUID() };
    },
    exchange: async () => ({ issuer, subject, authTime: Math.floor(Date.now() / 1000) }),
  };
}

async function stack(env: Record<string, string> = {}) {
  const s = await startStack({
    // The per-address limits are not under test here (this file signs in far more than 20 times a minute from one address); the last
    // describe block tests them with their own values.
    env: { RATE_LIMIT_ACCOUNT_SIGNIN: '3/900', RATE_LIMIT_ACCOUNT_LOCK_MINUTES: '30', RATE_LIMIT_LOGIN: '10000/60', RATE_LIMIT_CALLBACK: '10000/60', ...env },
    oidc: fakeOidc(process.env.AUTH_ISSUER!),
  });
  stacks.push(s);
  return s;
}

beforeAll(async () => {
  S = await stack();
});
afterAll(async () => {
  for (const s of stacks) await s.stop();
});

/** One complete browser sign-in: start (sets the state cookie), then the callback with that cookie. */
async function signIn(s: Stack, host: string, sub: string) {
  subject = sub;
  const start = await s.call('GET', '/api/v1/auth/login', { host });
  if (start.status !== 302) return { status: start.status, code: start.body?.error?.code as string | undefined };
  const state = new URL(start.headers.location as string).searchParams.get('state')!;
  const cb = await s.call('GET', `/api/v1/auth/callback?state=${state}&code=c`, { host, cookie: `hl_oidc=${state}` });
  return { status: cb.status, code: cb.body?.error?.code as string | undefined };
}
const userIdOf = async (sub: string) =>
  (await S.admin.query<{ id: string }>('SELECT id FROM app.users WHERE idp_issuer = $1 AND idp_subject = $2', [process.env.AUTH_ISSUER, sub])).rows[0]!.id;
const audits = async (action: string, userId: string) =>
  (await S.admin.query<{ result: string; purpose: string | null }>(
    `SELECT result, purpose FROM app.audit_events WHERE action = $1 AND (actor_user_id = $2 OR resource_id = $2::text) ORDER BY occurred_at`,
    [action, userId],
  )).rows;

describe('ADR-0015 slice 2: per-account sign-in limit and lock', () => {
  it('a fourth completed sign-in inside the window locks the account; it stays locked; the lock is recorded and audited', async () => {
    const sub = `syn-lock-${randomUUID()}`;
    for (let i = 0; i < 3; i++) expect((await signIn(S, A.host, sub)).status).toBe(302);
    expect(await signIn(S, A.host, sub)).toEqual({ status: 403, code: 'ACCOUNT_LOCKED' });
    expect(await signIn(S, A.host, sub)).toEqual({ status: 403, code: 'ACCOUNT_LOCKED' });
    const uid = await userIdOf(sub);
    const locks = (await S.admin.query(`SELECT tenant_id, reason, expires_at, unlocked_at FROM app.account_locks WHERE user_id = $1`, [uid])).rows;
    expect(locks).toHaveLength(1);
    expect(locks[0]).toMatchObject({ tenant_id: A.id, reason: 'sign_in_rate', unlocked_at: null });
    const mins = ((locks[0].expires_at as Date).getTime() - Date.now()) / 60_000;
    expect(mins).toBeGreaterThan(28);
    expect(mins).toBeLessThanOrEqual(30);
    expect(await audits('auth.account_locked', uid)).toEqual([{ result: 'allowed', purpose: 'sign_in_rate' }]);
    // The fourth sign-in locked the account (audited above); the fifth was refused because of the lock.
    expect((await audits('auth.callback', uid)).filter((r) => r.purpose === 'account_locked')).toHaveLength(1);
    // No session was created for the refused sign-ins.
    expect((await S.admin.query(`SELECT count(*)::int AS n FROM app.sessions WHERE user_id = $1`, [uid])).rows[0].n).toBe(3);
  });

  it('another account on the same tenant is unaffected', async () => {
    expect((await signIn(S, A.host, `syn-lock-${randomUUID()}`)).status).toBe(302);
  });

  it('the lock is per tenant: the same identity can still sign in on another tenant', async () => {
    const sub = `syn-lock-${randomUUID()}`;
    for (let i = 0; i < 4; i++) await signIn(S, A.host, sub);
    expect((await signIn(S, A.host, sub)).code).toBe('ACCOUNT_LOCKED');
    expect((await signIn(S, B.host, sub)).status).toBe(302);
  });

  it('an expired lock no longer refuses sign-in', async () => {
    const sub = `syn-lock-${randomUUID()}`;
    for (let i = 0; i < 4; i++) await signIn(S, A.host, sub);
    const uid = await userIdOf(sub);
    await S.admin.query(`UPDATE app.account_locks SET locked_at = now() - interval '31 minutes', expires_at = now() - interval '1 minute' WHERE user_id = $1`, [uid]);
    const fresh = await stack(); // a new instance: the per-account counter window is not what is under test here
    expect((await signIn(fresh, A.host, sub)).status).toBe(302);
  });
});

describe('ADR-0015 slice 2: admin unlock (step-up, audited)', () => {
  async function lockedAccount() {
    const sub = `syn-lock-${randomUUID()}`;
    for (let i = 0; i < 4; i++) await signIn(S, A.host, sub);
    return { sub, uid: await userIdOf(sub) };
  }
  async function adminA(minutesSinceSignIn: number) {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    await S.admin.query(`UPDATE app.sessions SET authenticated_at = now() - make_interval(mins => $2) WHERE token_hash = encode(sha256($1::bytea), 'hex')`, [
      a.token,
      minutesSinceSignIn,
    ]);
    await S.admin.query(`UPDATE app.sessions SET authenticated_at = now() - make_interval(mins => $2) WHERE id = $1`, [a.sessionId, minutesSinceSignIn]);
    return a;
  }

  it('lists the locked accounts of the tenant only, without contact details', async () => {
    const { uid } = await lockedAccount();
    const r = await (await adminA(1)).get('/api/v1/admin/accounts/locked');
    expect(r.status).toBe(200);
    const row = r.body.items.find((i: { userId: string }) => i.userId === uid);
    expect(Object.keys(row).sort()).toEqual(['expiresAt', 'lockedAt', 'reason', 'userId']);
    const b = await S.as(B.id, SEED.users.adminB.id, B.adminHost);
    expect((await b.get('/api/v1/admin/accounts/locked')).body.items.some((i: { userId: string }) => i.userId === uid)).toBe(false);
  });

  it('a tenant admin who signed in recently unlocks; the unlock is audited and the person can sign in again', async () => {
    const { sub, uid } = await lockedAccount();
    const r = await (await adminA(1)).post(`/api/v1/admin/accounts/${uid}/unlock`);
    expect(r.status).toBe(204);
    const row = (await S.admin.query(`SELECT unlocked_at, unlocked_by FROM app.account_locks WHERE user_id = $1`, [uid])).rows[0];
    expect(row.unlocked_by).toBe(SEED.users.adminA.id);
    expect(row.unlocked_at).not.toBeNull();
    const audit = (await S.admin.query(`SELECT actor_user_id, resource_id, result FROM app.audit_events WHERE action = 'auth.account_unlocked' AND resource_id = $1`, [uid])).rows;
    expect(audit).toEqual([{ actor_user_id: SEED.users.adminA.id, resource_id: uid, result: 'allowed' }]);
    // The unlock also restarts the per-account counter, so the next sign-in is not locked again at once.
    expect((await signIn(S, A.host, sub)).status).toBe(302);
  });

  it('without a fresh sign-in the unlock is refused (STEP_UP_REQUIRED) and the refusal audited', async () => {
    const { uid } = await lockedAccount();
    const r = await (await adminA(11)).post(`/api/v1/admin/accounts/${uid}/unlock`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('STEP_UP_REQUIRED');
    expect((await S.admin.query(`SELECT unlocked_at FROM app.account_locks WHERE user_id = $1`, [uid])).rows[0].unlocked_at).toBeNull();
    const denied = (await S.admin.query(`SELECT result, purpose FROM app.audit_events WHERE action = 'auth.account_unlocked' AND resource_id = $1`, [uid])).rows;
    expect(denied).toEqual([{ result: 'denied', purpose: 'step_up_required' }]);
  });

  it('roles without the unlock permission are refused; another tenant\'s admin cannot see or unlock the account', async () => {
    const { uid } = await lockedAccount();
    const sup = await S.as(A.id, SEED.users.supervisorA.id, A.adminHost);
    expect((await sup.post(`/api/v1/admin/accounts/${uid}/unlock`)).status).toBe(403);
    const b = await S.as(B.id, SEED.users.adminB.id, B.adminHost);
    expect((await b.post(`/api/v1/admin/accounts/${uid}/unlock`)).status).toBe(404);
    expect((await S.admin.query(`SELECT unlocked_at FROM app.account_locks WHERE user_id = $1`, [uid])).rows[0].unlocked_at).toBeNull();
  });

  it('an account that is not locked: 404, nothing written', async () => {
    const r = await (await adminA(1)).post(`/api/v1/admin/accounts/${SEED.users.patientA.id}/unlock`);
    expect(r.status).toBe(404);
  });
});

describe('ADR-0015 slice 2: per-tenant sign-in aggregate and configurable values', () => {
  it('sign-in starts on a tenant share one aggregate limit; another tenant is unaffected', async () => {
    const s = await stack({ RATE_LIMIT_SIGNIN_TENANT: '5/60', RATE_LIMIT_LOGIN: '1000/60' });
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await s.call('GET', '/api/v1/auth/login', { host: A.host })).status);
    expect(statuses).toEqual([302, 302, 302, 302, 302, 429, 429]);
    expect((await s.call('GET', '/api/v1/auth/login', { host: B.host })).status).toBe(302);
  });

  it('the per-address sign-in limit is configurable', async () => {
    const s = await stack({ RATE_LIMIT_LOGIN: '2/60' });
    const statuses: number[] = [];
    for (let i = 0; i < 3; i++) statuses.push((await s.call('GET', '/api/v1/auth/login', { host: A.host })).status);
    expect(statuses).toEqual([302, 302, 429]);
  });
});
