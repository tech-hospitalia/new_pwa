/**
 * D-50 (ADR-0013 §4, advisor decision 2026-12-02): session limits per surface — patient idle 30 min / total 12 h; clinician idle 15 min /
 * total 12 h; admin (incl. clinical supervisor) idle 15 min / total 8 h — and the session a browser presents when it signs in again is
 * retired, whoever it belonged to (session rotation).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { createSession, retirePresentedSession, SESSION_LIMITS } from '../../apps/api/src/domains/identity/index.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
let S: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});

const idle = (sessionId: string, minutes: number) =>
  S.admin.query(`UPDATE app.sessions SET last_seen_at = now() - make_interval(mins => $2) WHERE id = $1`, [sessionId, minutes]);
const lifetimeHours = async (sessionId: string) =>
  Number((await S.admin.query(`SELECT extract(epoch FROM expires_at - created_at) / 3600 AS h FROM app.sessions WHERE id = $1`, [sessionId])).rows[0].h);

describe('D-50 limits per surface', () => {
  it('the limits are the decided values', () => {
    expect(SESSION_LIMITS).toEqual({
      patient: { idleMs: 30 * 60_000, absoluteMs: 12 * 3_600_000 },
      provider: { idleMs: 15 * 60_000, absoluteMs: 8 * 3_600_000 },
      admin: { idleMs: 15 * 60_000, absoluteMs: 8 * 3_600_000 },
    });
  });

  it('patient: still signed in after 16 idle minutes, signed out after 31; lasts 12 h in total', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    expect(await lifetimeHours(p.sessionId)).toBeCloseTo(12, 1);
    await idle(p.sessionId, 16);
    expect((await p.get('/api/v1/me')).status).toBe(200);
    await idle(p.sessionId, 31);
    expect((await p.get('/api/v1/me')).status).toBe(401);
  });

  it('clinician: signed out after 16 idle minutes; lasts 8 h in total (D-50 amendment)', async () => {
    const c = await S.as(A.id, SEED.users.providerA.id, A.providerHost);
    expect(await lifetimeHours(c.sessionId)).toBeCloseTo(8, 1);
    await idle(c.sessionId, 14);
    expect((await c.get('/api/v1/me')).status).toBe(200);
    await idle(c.sessionId, 16);
    expect((await c.get('/api/v1/me')).status).toBe(401);
  });

  it('admin and clinical supervisor: signed out after 16 idle minutes; last 8 h in total', async () => {
    for (const user of [SEED.users.adminA.id, SEED.users.supervisorA.id]) {
      const a = await S.as(A.id, user, A.adminHost);
      expect(await lifetimeHours(a.sessionId)).toBeCloseTo(8, 1);
      await idle(a.sessionId, 16);
      expect((await a.get('/api/v1/me')).status).toBe(401);
    }
  });
});

describe('D-50 session rotation on sign-in', () => {
  it("retires the presented session, even another person's on a shared browser, and only on this tenant and surface", async () => {
    const mine = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const someoneElse = await S.as(A.id, SEED.users.supervisorA.id, A.adminHost);
    expect((await someoneElse.get('/api/v1/me')).status).toBe(200);
    // The admin signs in on the browser that still holds the supervisor's cookie.
    await S.db.withTenant({ tenantId: A.id }, async (tx) => {
      await retirePresentedSession(tx, A.id, 'admin', someoneElse.token);
      await createSession(tx, A.id, SEED.users.adminA.id, S.env.SESSION_SECRET, 'admin');
    });
    expect((await someoneElse.get('/api/v1/me')).status).toBe(401);
    expect((await mine.get('/api/v1/me')).status).toBe(200);
    const row = (await S.admin.query(`SELECT revoked_at FROM app.sessions WHERE id = $1`, [someoneElse.sessionId])).rows[0];
    expect(row.revoked_at).not.toBeNull();
  });

  it('a token from another tenant or another surface is not touched', async () => {
    const b = await S.as(SEED.tenantB.id, SEED.users.adminB.id, SEED.tenantB.adminHost);
    const patient = await S.as(A.id, SEED.users.patientA.id, A.host);
    await S.db.withTenant({ tenantId: A.id }, (tx) => retirePresentedSession(tx, A.id, 'admin', b.token));
    await S.db.withTenant({ tenantId: A.id }, (tx) => retirePresentedSession(tx, A.id, 'admin', patient.token));
    expect((await b.get('/api/v1/me')).status).toBe(200);
    expect((await patient.get('/api/v1/me')).status).toBe(200);
  });
});
