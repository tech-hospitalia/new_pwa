/**
 * Phase 4 Task 5 — F09 notification preferences. In-app updates are the transactional record and always delivered;
 * email/SMS respect the patient's choice and stay suppressed while no vendor is approved; reminders can be switched off.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { drainOutbox, idemKey, patientFreeSlots, startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.admin.query(`DELETE FROM app.outbox_events WHERE payload->>'it' = 'qa22-backlog'`);
  const p = await S.as(A.id, SEED.users.patientA.id, A.host);
  // Free the slots for later suites (patient overlap would otherwise block their holds).
  for (const b of created) await p.post(`/api/v1/appointments/${b.id}/cancel`, { version: b.version, reason: 'other' });
  const cur = (await p.get('/api/v1/notifications/preferences')).body;
  await p.put('/api/v1/notifications/preferences', { version: cur.version, email: false, sms: false, reminders: true });
  await S.stop();
});

let slotPick = 0;
const created: { id: string; version: number }[] = [];
async function confirmedBooking() {
  const p = await S.as(A.id, SEED.users.patientA.id, A.host);
  const slots = await patientFreeSlots(S, { host: A.host, patientId: SEED.patients.patientA.id, serviceId: SEED.services.aConsult, providerId: SEED.providers.aSecond, minLeadHours: 48 });
  const slot = slots[slots.length - 1 - slotPick++ * 2]!;
  const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot.providerId, startsAt: slot.startsAt }, { 'idempotency-key': idemKey() });
  const c = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
  expect(c.status).toBe(200);
  created.push({ id: c.body.id, version: c.body.version });
  return c.body as { id: string; version: number; startsAt: string };
}

const rows = async (bookingId: string, template: string) =>
  (
    await S.admin.query<{ channel: string; status: string; status_reason: string | null }>(
      'SELECT channel, status, status_reason FROM app.notifications WHERE booking_id = $1 AND template_key = $2 ORDER BY channel::text',
      [bookingId, template],
    )
  ).rows;

describe('F09 notification preferences', () => {
  it('defaults: in-app on, email/SMS off, reminders on; only the owner reads and writes, with a version check', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const g = await p.get('/api/v1/notifications/preferences');
    expect(g.status).toBe(200);
    expect(g.headers['cache-control']).toBe('no-store');
    expect(g.body).toMatchObject({ inApp: true });
    const u = await p.put('/api/v1/notifications/preferences', { version: g.body.version, email: true, sms: false, reminders: false });
    expect(u.body).toMatchObject({ email: true, sms: false, reminders: false, version: g.body.version + 1 });
    const stale = await p.put('/api/v1/notifications/preferences', { version: g.body.version, email: false, sms: false, reminders: true });
    expect(stale.body.error.code).toBe('STALE_VERSION');
    expect((await p.put('/api/v1/notifications/preferences', { version: u.body.version, email: true, sms: false, reminders: false, inApp: false })).status).toBe(422);
    const other = await S.as(A.id, SEED.users.patientA2.id, A.host);
    expect((await other.get('/api/v1/notifications/preferences')).body).toMatchObject({ email: false, reminders: true });
    expect((await (await S.as(A.id, SEED.users.adminA.id, A.adminHost)).get('/api/v1/notifications/preferences')).status).toBe(404);
  });

  it('delivery honours the choice: in-app delivered; opted-out channel "preference_off"; opted-in channel still "integration_disabled"', async () => {
    // QA-22: other tests leave older pending events (bookings they created, reminders that came due); one worker batch takes the 20 oldest,
    // so this test's event was reached or not depending on file order and the time of day. Recreate that backlog on purpose.
    await S.admin.query(
      `INSERT INTO app.outbox_events (tenant_id, topic, aggregate_id, payload, available_at)
       SELECT $1, 'booking.reminder_due', gen_random_uuid(), '{"it":"qa22-backlog"}'::jsonb, now() - interval '1 hour' FROM generate_series(1, 25)`,
      [A.id],
    );
    const b = await confirmedBooking();
    await drainOutbox(S.workerDb);
    expect(await rows(b.id, 'booking.confirmed')).toEqual([
      { channel: 'email', status: 'suppressed', status_reason: 'integration_disabled' },
      { channel: 'in_app', status: 'delivered', status_reason: null },
      { channel: 'sms', status: 'suppressed', status_reason: 'preference_off' },
    ]);
  });

  it('reminders switched off: the reminder is recorded as suppressed by preference on every channel', async () => {
    const b = await confirmedBooking();
    await S.admin.query(
      `INSERT INTO app.outbox_events (tenant_id, topic, aggregate_id, payload) VALUES ($1, 'booking.reminder_due', $2, $3)`,
      [A.id, b.id, JSON.stringify({ bookingId: b.id, patientUserId: SEED.users.patientA.id, startsAt: b.startsAt, version: b.version })],
    );
    await drainOutbox(S.workerDb);
    const r = await rows(b.id, 'booking.reminder');
    expect(r.map((x) => `${x.channel}:${x.status}:${x.status_reason}`)).toEqual(['email:suppressed:preference_off', 'in_app:suppressed:preference_off', 'sms:suppressed:preference_off']);
  });

  it('worker and request roles cannot read other users\' preferences directly', async () => {
    await expect(S.workerDb.withTenant({ tenantId: A.id }, (tx) => tx.query('SELECT * FROM app.notification_preferences'))).rejects.toThrow(/permission denied/);
    const r = await S.db.withTenant({ tenantId: A.id, userId: SEED.users.patientA2.id }, (tx) =>
      tx.query('SELECT 1 FROM app.notification_preferences WHERE user_id = $1', [SEED.users.patientA.id]));
    expect(r.rowCount).toBe(0);
  });
});
