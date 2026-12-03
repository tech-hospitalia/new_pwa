/**
 * AT03 under repeated contention — regression for PostgreSQL deadlocks in the booking exclusion check (two concurrent writes
 * of overlapping bookings), which surfaced as HTTP 500 instead of a slot conflict. Own file: a fresh API instance, so the
 * per-patient booking rate limit (30/min) is not consumed by other tests.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { idemKey, patientFreeSlots, startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});
describe('AT03 under repeated contention (deadlock regression)', () => {
  it('ten rounds of two patients holding the same slot: always exactly one 201 and one 409, never 500', async () => {
    const p1 = await S.as(A.id, SEED.users.patientA.id, A.host);
    const p2 = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const pts = [SEED.patients.patientA.id, SEED.patients.patientA2.id];
    // Start from no active holds (what the worker does when holds lapse), so the one-hold limit cannot interfere.
    await S.admin.query(`UPDATE app.bookings SET status = 'expired', version = version + 1, hold_expires_at = NULL WHERE patient_id = ANY($1) AND status = 'slot_held'`, [pts]);
    const opts = (patientId: string) => ({ host: A.host, patientId, serviceId: SEED.services.aConsult, providerId: SEED.providers.aSecond });
    const forA2 = new Set((await patientFreeSlots(S, opts(pts[1]!))).map((x) => x.startsAt));
    const slots = (await patientFreeSlots(S, opts(pts[0]!))).filter((x) => forA2.has(x.startsAt)).slice(-10);
    expect(slots.length).toBe(10);
    for (const slot of slots) {
      const body = { serviceId: SEED.services.aConsult, providerId: slot.providerId, startsAt: slot.startsAt };
      const [r1, r2] = await Promise.all([
        p1.post('/api/v1/appointments', body, { 'idempotency-key': idemKey() }),
        p2.post('/api/v1/appointments', body, { 'idempotency-key': idemKey() }),
      ]);
      // Release the winner before asserting, so a failure here cannot leak holds into later suites.
      if (r1.status === 201) await p1.post(`/api/v1/appointments/${r1.body.id}/cancel`, { version: r1.body.version, reason: 'other' });
      if (r2.status === 201) await p2.post(`/api/v1/appointments/${r2.body.id}/cancel`, { version: r2.body.version, reason: 'other' });
      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    }
  });
});
