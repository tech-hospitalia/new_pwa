/**
 * Gate 3b-11 (ADR-0010 §5): a booking write commits on the server but the response is lost. Retrying the same intent with
 * the same Idempotency-Key must replay the stored result with no second side effect, and a fresh request with an old
 * version must be rejected so the client re-fetches the true state. Never a duplicate booking, event or reminder.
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

const patient = () => S.as(A.id, SEED.users.patientA.id, A.host);

// Beyond the 24 h cancellation window (cancel/reschedule allowed) and clear of the patient's other bookings.
const freeSlots = () =>
  patientFreeSlots(S, { host: A.host, patientId: SEED.patients.patientA.id, serviceId: SEED.services.aConsult, providerId: SEED.providers.aSecond, minLeadHours: 48 });

async function sideEffects(bookingId: string) {
  const ev = await S.admin.query<{ to_status: string; reason: string | null }>(
    'SELECT to_status, reason FROM app.booking_status_events WHERE booking_id = $1 ORDER BY occurred_at, id', [bookingId]);
  const ob = await S.admin.query<{ topic: string }>('SELECT topic FROM app.outbox_events WHERE aggregate_id = $1 ORDER BY created_at, id', [bookingId]);
  return { events: ev.rows.map((r) => `${r.to_status}${r.reason ? `:${r.reason}` : ''}`), outbox: ob.rows.map((r) => r.topic) };
}

async function release(p: Awaited<ReturnType<typeof patient>>, id: string) {
  const cur = await p.get(`/api/v1/appointments/${id}`);
  if (['slot_held', 'confirmed'].includes(cur.body.status)) await p.post(`/api/v1/appointments/${id}/cancel`, { version: cur.body.version, reason: 'other' });
}

describe('3b-11 lost-response reconciliation', () => {
  it('hold: replaying the same key returns the same booking; no second hold, no HOLD_LIMIT', async () => {
    const p = await patient();
    const [slot] = await freeSlots();
    const key = idemKey();
    const body = { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: slot!.startsAt };
    const first = await p.post('/api/v1/appointments', body, { 'idempotency-key': key });
    expect(first.status).toBe(201);
    // Response "lost": the client retries the same intent with the same key.
    const replay = await p.post('/api/v1/appointments', body, { 'idempotency-key': key });
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toMatchObject({ id: first.body.id, version: first.body.version, status: 'slot_held' });
    const rows = await S.admin.query('SELECT 1 FROM app.bookings WHERE patient_id = $1 AND starts_at = $2 AND status = $3',
      [SEED.patients.patientA.id, slot!.startsAt, 'slot_held']);
    expect(rows.rowCount).toBe(1);
    await release(p, first.body.id);
  });

  it('confirm: replay and a racing duplicate yield one confirmation, one outbox event and at most one reminder', async () => {
    const p = await patient();
    const [slot] = await freeSlots();
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() });
    const key = idemKey();
    const [a, b] = await Promise.all([
      p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': key }),
      p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': key }),
    ]);
    expect([a.status, a.body, b.status, b.body]).toMatchObject([200, {}, 200, {}]);
    expect(a.body).toEqual(b.body);
    const late = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': key });
    expect(late.body).toMatchObject({ id: h.body.id, status: 'confirmed', version: h.body.version + 1 });
    const fx = await sideEffects(h.body.id);
    expect(fx.events.filter((e) => e === 'confirmed')).toHaveLength(1);
    expect(fx.outbox.filter((t) => t === 'booking.confirmed')).toHaveLength(1);
    expect(fx.outbox.filter((t) => t === 'booking.reminder_due').length).toBeLessThanOrEqual(1);
    // A fresh key with the old version is not a replay: rejected, so the client re-fetches and shows "confirmed".
    const fresh = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
    expect(fresh.body.error.code).toBe('STALE_VERSION');
    expect((await p.get(`/api/v1/appointments/${h.body.id}`)).body.status).toBe('confirmed');
    await release(p, h.body.id);
  });

  it('reschedule: same key replays (one move, one event, one outbox row); different body → IDEMPOTENCY_MISMATCH; no key + old version → STALE_VERSION', async () => {
    const p = await patient();
    const slots = await freeSlots();
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slots[0]!.providerId, startsAt: slots[0]!.startsAt }, { 'idempotency-key': idemKey() });
    const c = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
    const target = slots.find((s) => s.startsAt !== slots[0]!.startsAt && new Date(s.startsAt).getTime() - new Date(slots[0]!.startsAt).getTime() >= 3_600_000)!;
    const key = idemKey();
    const body = { version: c.body.version, startsAt: target.startsAt };
    const first = await p.post(`/api/v1/appointments/${h.body.id}/reschedule`, body, { 'idempotency-key': key });
    expect(first.status).toBe(200);
    const replay = await p.post(`/api/v1/appointments/${h.body.id}/reschedule`, body, { 'idempotency-key': key });
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body).toEqual(first.body);
    expect(replay.body.startsAt).toBe(new Date(target.startsAt).toISOString());
    const other = slots.find((s) => ![slots[0]!.startsAt, target.startsAt].includes(s.startsAt))!;
    const mismatch = await p.post(`/api/v1/appointments/${h.body.id}/reschedule`, { version: c.body.version, startsAt: other.startsAt }, { 'idempotency-key': key });
    expect(mismatch.body.error.code).toBe('IDEMPOTENCY_MISMATCH');
    const noKey = await p.post(`/api/v1/appointments/${h.body.id}/reschedule`, body);
    expect(noKey.body.error.code).toBe('STALE_VERSION');
    const fx = await sideEffects(h.body.id);
    expect(fx.events.filter((e) => e === 'confirmed:rescheduled')).toHaveLength(1);
    expect(fx.outbox.filter((t) => t === 'booking.rescheduled')).toHaveLength(1);
    await release(p, h.body.id);
  });

  it('cancel: same key replays the cancelled result; one cancel event and one outbox row', async () => {
    const p = await patient();
    const [slot] = await freeSlots();
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() });
    const c = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
    const key = idemKey();
    const body = { version: c.body.version, reason: 'patient_request' };
    const first = await p.post(`/api/v1/appointments/${h.body.id}/cancel`, body, { 'idempotency-key': key });
    const replay = await p.post(`/api/v1/appointments/${h.body.id}/cancel`, body, { 'idempotency-key': key });
    expect(first.body.status).toBe('cancelled');
    expect(replay.body).toEqual(first.body);
    const fx = await sideEffects(h.body.id);
    expect(fx.events.filter((e) => e.startsWith('cancelled'))).toHaveLength(1);
    expect(fx.outbox.filter((t) => t === 'booking.cancelled')).toHaveLength(1);
  });
});
