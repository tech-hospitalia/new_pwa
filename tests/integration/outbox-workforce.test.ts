/** F09 transactional outbox + notifications; F06 provider schedule; F08 tenant operations — real PostgreSQL. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { MAX_ATTEMPTS, processOutboxOnce, type Handler } from '../../apps/api/src/domains/notifications/index.js';
import { idemKey, startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});

async function book(userId: string, serviceId: string = SEED.services.aConsult, pick: (n: number) => number = (n) => n - 1, providerId?: string) {
  const p = await S.as(A.id, userId, A.host);
  const r = await S.call('GET', `/api/v1/services/${serviceId}/availability?from=${today()}&days=7${providerId ? `&providerId=${providerId}` : ''}`, { host: A.host });
  const slots = r.body.items as { providerId: string; startsAt: string }[];
  const slot = slots[pick(slots.length)]!;
  const h = await p.post('/api/v1/appointments', { serviceId, providerId: slot.providerId, startsAt: slot.startsAt }, { 'idempotency-key': idemKey() });
  expect(h.status).toBe(201);
  const c = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
  expect(c.status).toBe(200);
  return { p, appt: c.body };
}

async function drain(handler?: Handler) {
  for (let i = 0; i < 10; i++) {
    const r = await processOutboxOnce(S.workerDb, handler);
    if (r.processed + r.failed === 0) return;
  }
}

describe('F09 transactional outbox', () => {
  it('confirmation writes events atomically; worker creates one in-app notification and suppressed email/SMS', async () => {
    const { p, appt } = await book(SEED.users.patientA.id);
    const ev = await S.admin.query(`SELECT topic, payload FROM app.outbox_events WHERE aggregate_id = $1 ORDER BY id`, [appt.id]);
    expect(ev.rows.map((r) => r.topic)).toContain('booking.confirmed');
    // No PHI in payload: only opaque identifiers and the instant.
    for (const r of ev.rows) expect(Object.keys(r.payload).sort()).toEqual(['bookingId', 'patientUserId', 'startsAt', 'version']);
    await drain();
    const n = await S.admin.query(`SELECT channel, status, status_reason FROM app.notifications WHERE booking_id = $1 AND template_key = 'booking.confirmed' ORDER BY channel::text`, [appt.id]);
    expect(n.rows).toEqual([
      { channel: 'in_app', status: 'delivered', status_reason: null },
      // F09 (Phase 4): email/SMS are opt-in; a patient who has not opted in is recorded as "preference_off".
      { channel: 'email', status: 'suppressed', status_reason: 'preference_off' },
      { channel: 'sms', status: 'suppressed', status_reason: 'preference_off' },
    ].sort((a, b) => a.channel.localeCompare(b.channel)));
    const inbox = await p.get('/api/v1/notifications/me');
    expect(inbox.body.items.filter((x: { bookingId: string }) => x.bookingId === appt.id).map((x: { templateKey: string }) => x.templateKey)).toContain('booking.confirmed');
    // Another patient never sees it.
    const other = await S.as(A.id, SEED.users.patientA2.id, A.host);
    expect((await other.get('/api/v1/notifications/me')).body.items.find((x: { bookingId: string }) => x.bookingId === appt.id)).toBeUndefined();
  });

  it('a failed transaction leaves no outbox event (atomicity)', async () => {
    const before = await S.admin.query('SELECT count(*)::int n FROM app.outbox_events');
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const bad = await p.post('/api/v1/appointments/00000000-0000-4000-8000-000000000000/confirm', { version: 1 }, { 'idempotency-key': idemKey() });
    expect(bad.status).toBe(404);
    const after = await S.admin.query('SELECT count(*)::int n FROM app.outbox_events');
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  it('reprocessing the same event never duplicates notifications', async () => {
    const { appt } = await book(SEED.users.patientA2.id, SEED.services.aFollowUp);
    await drain();
    await S.admin.query(`UPDATE app.outbox_events SET processed_at = NULL, available_at = now() WHERE aggregate_id = $1 AND topic = 'booking.confirmed'`, [appt.id]);
    await drain();
    const n = await S.admin.query(`SELECT count(*)::int n FROM app.notifications WHERE booking_id = $1 AND template_key = 'booking.confirmed'`, [appt.id]);
    expect(n.rows[0].n).toBe(3);
  });

  it('failing handler retries with backoff, then dead-letters after the max attempts', async () => {
    await drain(); // only this test's event is pending below
    const { appt } = await book(SEED.users.patientA.id, SEED.services.aFollowUp, (n) => Math.floor(n / 2));
    const failing: Handler = async () => {
      throw Object.assign(new Error('vendor down'), { code: 'SIMULATED_FAILURE' });
    };
    for (let i = 0; i < MAX_ATTEMPTS + 1; i++) {
      await S.admin.query(`UPDATE app.outbox_events SET available_at = now() WHERE aggregate_id = $1 AND processed_at IS NULL AND dead_at IS NULL`, [appt.id]);
      await processOutboxOnce(S.workerDb, failing);
    }
    const r = await S.admin.query(`SELECT attempts, last_error, dead_at IS NOT NULL AS dead FROM app.outbox_events WHERE aggregate_id = $1 AND topic = 'booking.confirmed'`, [appt.id]);
    expect(r.rows[0]).toMatchObject({ last_error: 'SIMULATED_FAILURE', dead: true });
    expect(r.rows[0].attempts).toBeGreaterThanOrEqual(MAX_ATTEMPTS);
  });

  it('reminder for a cancelled booking is skipped; for a confirmed booking it is delivered once', async () => {
    const far = (n: number) => n - 3;
    const { p, appt } = await book(SEED.users.patientA2.id, SEED.services.aConsult, far);
    const rem = await S.admin.query(`SELECT id FROM app.outbox_events WHERE aggregate_id = $1 AND topic = 'booking.reminder_due'`, [appt.id]);
    expect(rem.rowCount).toBe(1);
    await S.admin.query(`UPDATE app.outbox_events SET available_at = now() WHERE id = $1`, [rem.rows[0].id]);
    await drain();
    let n = await S.admin.query(`SELECT count(*)::int n FROM app.notifications WHERE booking_id = $1 AND template_key = 'booking.reminder' AND channel = 'in_app'`, [appt.id]);
    expect(n.rows[0].n).toBe(1);

    const c = await p.post(`/api/v1/appointments/${appt.id}/cancel`, { version: appt.version, reason: 'patient_request' });
    expect(c.body.status).toBe('cancelled');
    await S.admin.query(`UPDATE app.outbox_events SET processed_at = NULL, available_at = now() WHERE id = $1`, [rem.rows[0].id]);
    await S.admin.query(`DELETE FROM app.notifications WHERE booking_id = $1 AND template_key = 'booking.reminder'`, [appt.id]);
    await drain();
    n = await S.admin.query(`SELECT count(*)::int n FROM app.notifications WHERE booking_id = $1 AND template_key = 'booking.reminder'`, [appt.id]);
    expect(n.rows[0].n).toBe(0);
  });

  it('worker expires stale holds across tenants', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const r = await S.call('GET', `/api/v1/services/${SEED.services.aConsult}/availability?from=${today()}&days=7`, { host: A.host });
    const s = r.body.items[1];
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: s.providerId, startsAt: s.startsAt }, { 'idempotency-key': idemKey() });
    await S.admin.query(`UPDATE app.bookings SET hold_expires_at = now() - interval '1 minute' WHERE id = $1`, [h.body.id]);
    await processOutboxOnce(S.workerDb);
    const st = await S.admin.query('SELECT status FROM app.bookings WHERE id = $1', [h.body.id]);
    expect(st.rows[0].status).toBe('expired');
  });
});

describe('F06 provider schedule (read side)', () => {
  it('provider sees only bookings assigned to them, with patient name; surfaces enforced', async () => {
    const mine = await book(SEED.users.patientA.id, SEED.services.aConsult, (n) => n - 2, SEED.providers.aDoctor);
    const notMine = await book(SEED.users.patientA2.id, SEED.services.aConsult, (n) => n - 2, SEED.providers.aSecond);
    const prov = await S.as(A.id, SEED.users.providerA.id, A.providerHost);
    const r = await prov.get(`/api/v1/provider/schedule?from=${today()}&days=14`);
    expect(r.status).toBe(200);
    const ids = r.body.items.map((x: { id: string }) => x.id);
    expect(ids).toContain(mine.appt.id);
    expect(ids).not.toContain(notMine.appt.id);
    expect(r.body.items.find((x: { id: string }) => x.id === mine.appt.id).patient).toEqual({ givenName: 'Synthetic', familyName: 'Patient-A' });
    // Provider API does not exist on the patient host.
    const onPatientHost = await S.as(A.id, SEED.users.providerA.id, A.host);
    expect((await onPatientHost.get(`/api/v1/provider/schedule?from=${today()}`)).status).toBe(404);
    // A patient on the provider host is forbidden.
    const pat = await S.as(A.id, SEED.users.patientA.id, A.providerHost);
    expect((await pat.get(`/api/v1/provider/schedule?from=${today()}`)).status).toBe(403);
  });

  it('provider cannot transition a booking assigned to someone else; check-in window enforced', async () => {
    const other = await book(SEED.users.patientA2.id, SEED.services.aConsult, (n) => n - 4, SEED.providers.aSecond);
    const prov = await S.as(A.id, SEED.users.providerA.id, A.providerHost);
    const r = await prov.post(`/api/v1/provider/appointments/${other.appt.id}/check-in`, { version: other.appt.version });
    expect(r.status).toBe(404);
    const mine = await book(SEED.users.patientA.id, SEED.services.aFollowUp, (n) => n - 4, SEED.providers.aDoctor);
    const early = await prov.post(`/api/v1/provider/appointments/${mine.appt.id}/check-in`, { version: mine.appt.version });
    expect(early.body.error.code).toBe('POLICY_WINDOW');
  });
});

describe('F08 tenant operations', () => {
  it('admin creates a service linked to an own provider → patients can see and book it; cross-tenant provider rejected', async () => {
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const body = {
      code: `it-${Date.now().toString(36)}`,
      name: { ar: 'خدمة اختبار', en: 'Integration test service' },
      description: { ar: '', en: '' },
      preparation: { ar: '', en: '' },
      location: { ar: 'عيادة', en: 'Clinic' },
      category: 'general-practice',
      modality: 'clinic',
      durationMinutes: 30,
      priceMinor: 12345,
      taxRateBp: 0,
      cancellationHours: 24,
      providerIds: [SEED.providers.aSecond],
    };
    const c = await admin.post('/api/v1/admin/services', body);
    expect(c.status).toBe(201);
    const list = await S.call('GET', '/api/v1/services', { host: A.host });
    expect(list.body.items.find((x: { id: string }) => x.id === c.body.id)).toMatchObject({ priceMinor: 12345, currency: 'EGP' });
    const crossProvider = await admin.post('/api/v1/admin/services', { ...body, code: `${body.code}-x`, providerIds: [SEED.providers.bDoctor] });
    expect(crossProvider.status).toBe(404);
    // Deactivate with optimistic concurrency.
    const stale = await admin.patch(`/api/v1/admin/services/${c.body.id}`, { version: 9, status: 'inactive' });
    expect(stale.body.error.code).toBe('STALE_VERSION');
    const off = await admin.patch(`/api/v1/admin/services/${c.body.id}`, { version: 1, status: 'inactive' });
    expect(off.status).toBe(200);
    expect((await S.call('GET', `/api/v1/services/${c.body.id}`, { host: A.host })).status).toBe(404);
  });

  it('credential verification approves a pending provider; rejection keeps them unbookable', async () => {
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const list = await admin.get('/api/v1/admin/providers');
    const pending = list.body.items.find((x: { id: string }) => x.id === SEED.providers.aPending);
    expect(pending.status).toBe('pending');
    const credId = pending.credentials[0].id;
    const rej = await admin.post(`/api/v1/admin/providers/${SEED.providers.aPending}/credentials/${credId}/verify`, { decision: 'rejected' });
    expect(rej.body.providerStatus).toBe('pending');
    const ok = await admin.post(`/api/v1/admin/providers/${SEED.providers.aPending}/credentials/${credId}/verify`, { decision: 'verified' });
    expect(ok.body.providerStatus).toBe('approved');
    const audit = await S.admin.query(`SELECT action FROM app.audit_events WHERE resource_id = $1 ORDER BY id DESC LIMIT 2`, [credId]);
    expect(audit.rows.map((r) => r.action)).toEqual(['provider_credential.verified', 'provider_credential.rejected']);
    // Restore fixture state for other suites.
    await S.admin.query(`UPDATE app.providers SET status = 'pending' WHERE id = $1`, [SEED.providers.aPending]);
    await S.admin.query(`UPDATE app.provider_credentials SET status = 'pending', verified_by = NULL, verified_at = NULL WHERE id = $1`, [credId]);
  });

  it('role grants: admin-only, existing members only, never tenant_admin, never self; audited', async () => {
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const g = await admin.post(`/api/v1/admin/members/${SEED.users.patientA2.id}/roles`, { role: 'scheduler', active: true });
    expect(g.status).toBe(200);
    const members = await admin.get('/api/v1/admin/members');
    expect(members.body.items.find((m: { userId: string }) => m.userId === SEED.users.patientA2.id).roles).toEqual(['patient', 'scheduler']);
    expect((await admin.post(`/api/v1/admin/members/${SEED.users.patientA2.id}/roles`, { role: 'tenant_admin', active: true })).status).toBe(422);
    expect((await admin.post(`/api/v1/admin/members/${SEED.users.adminA.id}/roles`, { role: 'scheduler', active: true })).status).toBe(403);
    // User from another tenant (not a member of A) → not found, no cross-tenant membership created.
    expect((await admin.post(`/api/v1/admin/members/${SEED.users.patientB.id}/roles`, { role: 'scheduler', active: true })).status).toBe(404);
    const leak = await S.admin.query(`SELECT count(*)::int n FROM app.memberships WHERE tenant_id = $1 AND user_id = $2`, [A.id, SEED.users.patientB.id]);
    expect(leak.rows[0].n).toBe(0);
    // Direct DB call by a non-admin is refused inside the definer function.
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.patientA.id }, (tx) => tx.query(`SELECT app.admin_set_role($1, 'scheduler', true, 't')`, [SEED.users.patientA2.id])),
    ).rejects.toThrow(/forbidden/);
    const rv = await admin.post(`/api/v1/admin/members/${SEED.users.patientA2.id}/roles`, { role: 'scheduler', active: false });
    expect(rv.status).toBe(200);
    const audit = await S.admin.query(`SELECT action FROM app.audit_events WHERE resource_id = $1 ORDER BY id DESC LIMIT 2`, [`${SEED.users.patientA2.id}:scheduler`]);
    expect(audit.rows.map((r) => r.action)).toEqual(['role.revoke', 'role.grant']);
  });

  it('non-admins are denied (audited); admin of B cannot see A’s bookings; metrics/bookings scoped', async () => {
    const pat = await S.as(A.id, SEED.users.patientA.id, A.adminHost);
    const d = await pat.get('/api/v1/admin/bookings');
    expect(d.status).toBe(403);
    const prov = await S.as(A.id, SEED.users.providerA.id, A.adminHost);
    expect((await prov.get('/api/v1/admin/services')).status).toBe(403);
    const adminB = await S.as(B.id, SEED.users.adminB.id, B.adminHost);
    const bb = await adminB.get('/api/v1/admin/bookings');
    expect(bb.status).toBe(200);
    const aIds = (await S.admin.query(`SELECT id FROM app.bookings WHERE tenant_id = $1`, [A.id])).rows.map((r) => r.id);
    expect(bb.body.items.some((x: { id: string }) => aIds.includes(x.id))).toBe(false);
    const adminA = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const m = await adminA.get('/api/v1/admin/metrics');
    expect(m.body.activeServices).toBeGreaterThanOrEqual(2);
    const page = await adminA.get('/api/v1/admin/bookings');
    expect(page.body.items.length).toBeGreaterThan(0);
    expect((await adminA.get('/api/v1/admin/bookings?cursor=not-a-cursor')).status).toBe(422);
  });

  it('availability replacement is admin-only and tenant-scoped', async () => {
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    // The PUT now requires the content version last read (GAP-01 review: no silent overwrite between admins).
    const version = async (id: string) => ((await admin.get('/api/v1/admin/providers')).body.items.find((x: { id: string }) => x.id === id)?.availabilityVersion as string) ?? '0'.repeat(32);
    const r = await admin.put(`/api/v1/admin/providers/${SEED.providers.aPending}/availability`, { rules: [{ weekday: 1, startMinute: 600, endMinute: 720 }], expectedVersion: await version(SEED.providers.aPending) });
    expect(r.body).toEqual({ providerId: SEED.providers.aPending, rules: 1 });
    const cross = await admin.put(`/api/v1/admin/providers/${SEED.providers.bDoctor}/availability`, { rules: [], expectedVersion: '0'.repeat(32) });
    expect(cross.status).toBe(404);
    const bad = await admin.put(`/api/v1/admin/providers/${SEED.providers.aPending}/availability`, { rules: [{ weekday: 1, startMinute: 700, endMinute: 600 }], expectedVersion: await version(SEED.providers.aPending) });
    expect(bad.status).toBe(422);
  });
});

describe('security review regressions (workforce)', () => {
  it('tenant admin cannot grant clinical roles, even by calling the database function directly', async () => {
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    expect((await admin.post(`/api/v1/admin/members/${SEED.users.patientA2.id}/roles`, { role: 'clinical_supervisor', active: true })).status).toBe(422);
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.adminA.id }, (tx) =>
        tx.query(`SELECT app.admin_set_role($1, 'clinical_supervisor', true, 't')`, [SEED.users.patientA2.id]),
      ),
    ).rejects.toThrow(/not grantable/);
  });

  it('an admin who is also the clinician cannot verify their own credential', async () => {
    await S.admin.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1,$2,'tenant_admin') ON CONFLICT (tenant_id, user_id, role) DO UPDATE SET status = 'active'`, [A.id, SEED.users.providerA.id]);
    try {
      const self = await S.as(A.id, SEED.users.providerA.id, A.adminHost);
      const cred = await S.admin.query('SELECT id FROM app.provider_credentials WHERE provider_id = $1', [SEED.providers.aDoctor]);
      const r = await self.post(`/api/v1/admin/providers/${SEED.providers.aDoctor}/credentials/${cred.rows[0].id}/verify`, { decision: 'verified' });
      expect(r.status).toBe(403);
    } finally {
      await S.admin.query(`UPDATE app.memberships SET status = 'revoked' WHERE tenant_id = $1 AND user_id = $2 AND role = 'tenant_admin'`, [A.id, SEED.users.providerA.id]);
    }
  });

  it('revoking the provider role removes database access to assigned bookings and patients', async () => {
    const asProv = () => S.db.withTenant({ tenantId: A.id, userId: SEED.users.providerA.id }, (tx) => tx.query('SELECT count(*)::int n FROM app.bookings'));
    expect((await asProv()).rows[0].n).toBeGreaterThan(0);
    await S.admin.query(`UPDATE app.memberships SET status = 'revoked' WHERE tenant_id = $1 AND user_id = $2 AND role = 'provider'`, [A.id, SEED.users.providerA.id]);
    try {
      expect((await asProv()).rows[0].n).toBe(0);
    } finally {
      await S.admin.query(`UPDATE app.memberships SET status = 'active' WHERE tenant_id = $1 AND user_id = $2 AND role = 'provider'`, [A.id, SEED.users.providerA.id]);
    }
  });

  it('a reminder from before a reschedule is skipped even if the booking returns to its original time', async () => {
    const { p, appt } = await book(SEED.users.patientA.id, SEED.services.aConsult, (n) => n - 5, SEED.providers.aSecond);
    const oldRem = await S.admin.query(`SELECT id FROM app.outbox_events WHERE aggregate_id = $1 AND topic = 'booking.reminder_due'`, [appt.id]);
    const slots = (await S.call('GET', `/api/v1/services/${SEED.services.aConsult}/availability?from=${today()}&days=7&providerId=${SEED.providers.aSecond}`, { host: A.host })).body.items;
    const moved = await p.post(`/api/v1/appointments/${appt.id}/reschedule`, { version: appt.version, startsAt: slots[slots.length - 1].startsAt });
    expect(moved.status).toBe(200);
    const back = await p.post(`/api/v1/appointments/${appt.id}/reschedule`, { version: moved.body.version, startsAt: appt.startsAt });
    expect(back.status).toBe(200);
    await S.admin.query(`UPDATE app.outbox_events SET available_at = now() WHERE aggregate_id = $1 AND topic = 'booking.reminder_due'`, [appt.id]);
    await drain();
    const n = await S.admin.query(`SELECT count(*)::int n FROM app.notifications WHERE booking_id = $1 AND template_key = 'booking.reminder' AND channel = 'in_app'`, [appt.id]);
    expect(n.rows[0].n).toBe(1); // only the reminder for the current version
    expect(oldRem.rowCount).toBe(1);
  });
});

describe('reminder timing (owner decision ADR-0007)', () => {
  it('schedules exactly one reminder 10 minutes before the appointment', async () => {
    const { appt } = await book(SEED.users.patientA2.id, SEED.services.aFollowUp, (n) => n - 6);
    const r = await S.admin.query(
      `SELECT extract(epoch FROM ($2::timestamptz - available_at))::int AS lead_s FROM app.outbox_events WHERE aggregate_id = $1 AND topic = 'booking.reminder_due'`,
      [appt.id, appt.startsAt],
    );
    expect(r.rows).toEqual([{ lead_s: 600 }]);
  });
});
