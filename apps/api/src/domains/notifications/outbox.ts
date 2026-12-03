import type { Database, Tx } from '../../db/database.js';
import { errorFields, log } from '../../http/log.js';

export type Topic =
  | 'booking.confirmed'
  | 'booking.cancelled'
  | 'booking.rescheduled'
  | 'booking.reminder_due'
  // Encounter releases (ADR-0011): generic copy only, aggregate = the appointment, never note text.
  | 'encounter.released'
  | 'encounter.addendum_released';

/** Payloads carry opaque identifiers only — no names, contacts or clinical content. */
export interface BookingPayload {
  bookingId: string;
  patientUserId: string;
  startsAt: string;
  /** Booking version after the change that produced the event; reminders are valid only for that exact version. */
  version: number;
}

/** Written in the SAME transaction as the business change, so an event exists iff the change committed. */
export async function enqueue(tx: Tx, tenantId: string, topic: Topic, payload: BookingPayload, availableAt?: Date): Promise<void> {
  await tx.query(
    `INSERT INTO app.outbox_events (tenant_id, topic, aggregate_id, payload, available_at) VALUES ($1,$2,$3,$4, COALESCE($5, now()))`,
    [tenantId, topic, payload.bookingId, JSON.stringify(payload), availableAt ?? null],
  );
}

/** Owner decision 2026-11-28 (ADR-0007): a single reminder 10 minutes before the appointment. */
export const REMINDER_LEAD_MS = 10 * 60 * 1000;

/** Reminder REMINDER_LEAD_MS before start; if that moment has already passed, none is scheduled. */
export async function enqueueReminder(tx: Tx, tenantId: string, payload: BookingPayload): Promise<void> {
  const at = new Date(new Date(payload.startsAt).getTime() - REMINDER_LEAD_MS);
  if (at.getTime() > Date.now()) await enqueue(tx, tenantId, 'booking.reminder_due', payload, at);
}

const TEMPLATE: Record<Topic, string> = {
  'booking.confirmed': 'booking.confirmed',
  'booking.cancelled': 'booking.cancelled',
  'booking.rescheduled': 'booking.rescheduled',
  'booking.reminder_due': 'booking.reminder',
  'encounter.released': 'encounter.released',
  'encounter.addendum_released': 'encounter.updated',
};

export const MAX_ATTEMPTS = 5;

export type Handler = (tx: Tx, e: { id: string; tenantId: string; topic: Topic; payload: BookingPayload }) => Promise<void>;

/**
 * Default handler: in-app notification delivered to the patient's inbox; email and SMS recorded as suppressed because
 * no notification vendor is approved (F09). Dedupe key = event + channel, so reprocessing never duplicates.
 */
export const notifyHandler: Handler = async (tx, e) => {
  if (e.topic === 'booking.reminder_due') {
    const s = await tx.query<{ status: string; version: number }>('SELECT status, version FROM app.booking_state($1)', [e.payload.bookingId]);
    const st = s.rows[0];
    // Skip stale reminders: cancelled, or changed since (a reschedule enqueues a new reminder with the new version).
    if (!st || st.status !== 'confirmed' || st.version !== e.payload.version) return;
  }
  // F09 preferences: reminders are optional; email/SMS are opt-in and, even when chosen, stay suppressed until a vendor is approved.
  const pref = (await tx.query<{ email: boolean; sms: boolean; reminders: boolean }>('SELECT email, sms, reminders FROM app.notification_preferences_for($1)', [e.payload.patientUserId])).rows[0] ?? {
    email: false,
    sms: false,
    reminders: true,
  };
  const reminderOff = e.topic === 'booking.reminder_due' && !pref.reminders;
  for (const channel of ['in_app', 'email', 'sms'] as const) {
    const chosen = channel === 'in_app' || (channel === 'email' ? pref.email : pref.sms);
    const delivered = channel === 'in_app' && !reminderOff;
    const reason = delivered ? null : reminderOff || !chosen ? 'preference_off' : 'integration_disabled';
    await tx.query('SELECT app.deliver_notification($1, $2, $3, $4::app.notification_channel, $5::app.notification_status, $6, $7)', [
      e.payload.patientUserId,
      e.payload.bookingId,
      TEMPLATE[e.topic],
      channel,
      delivered ? 'delivered' : 'suppressed',
      reason,
      `${e.id}:${channel}`,
    ]);
  }
};

/** One worker pass: expire stale holds, claim a batch with a lease, process each event under its tenant's RLS context. */
/** `db` must be the worker identity (hl_worker); the request role cannot call these functions (migration 0006). */
export async function processOutboxOnce(db: Database, handler: Handler = notifyHandler, batch = 20): Promise<{ processed: number; failed: number }> {
  await db.withoutTenant((tx) => tx.query('SELECT app.expire_stale_holds_all()'));
  const claimed = await db.withoutTenant((tx) => tx.query<{ id: string; tenant_id: string }>('SELECT id, tenant_id FROM app.claim_outbox($1, 60)', [batch]));
  let processed = 0;
  let failed = 0;
  for (const c of claimed.rows) {
    try {
      await db.withTenant({ tenantId: c.tenant_id }, async (tx) => {
        const r = await tx.query<{ topic: Topic; payload: BookingPayload; processed_at: Date | null }>(
          'SELECT topic, payload, processed_at FROM app.outbox_events WHERE id = $1 FOR UPDATE',
          [c.id],
        );
        const ev = r.rows[0];
        if (!ev || ev.processed_at) return;
        await handler(tx, { id: c.id, tenantId: c.tenant_id, topic: ev.topic, payload: ev.payload });
        await tx.query('UPDATE app.outbox_events SET processed_at = now(), locked_until = NULL, last_error = NULL WHERE id = $1', [c.id]);
      });
      processed++;
    } catch (err) {
      failed++;
      const code = String((err as { code?: string }).code ?? (err as Error).name ?? 'error').replace(/[^A-Za-z0-9_:.-]/g, '').slice(0, 80) || 'error';
      // Exponential backoff with jitter; dead-letter after MAX_ATTEMPTS for manual reconciliation.
      await db.withTenant({ tenantId: c.tenant_id }, (tx) =>
        tx.query(
          `UPDATE app.outbox_events SET last_error = $2, locked_until = NULL,
             available_at = now() + make_interval(secs => least(3600, (2 ^ attempts) * 10) + floor(random() * 5)),
             dead_at = CASE WHEN attempts >= $3 THEN now() END
           WHERE id = $1`,
          [c.id, code, MAX_ATTEMPTS],
        ),
      );
      log('warn', 'outbox_event_failed', { code });
    }
  }
  return { processed, failed };
}

/** Durable polling loop (state lives in PostgreSQL; safe to run several instances thanks to SKIP LOCKED leases). */
export function startOutboxWorker(db: Database, intervalMs = 5000): () => void {
  let running = false;
  const t = setInterval(() => {
    if (running) return;
    running = true;
    processOutboxOnce(db)
      .catch((e: unknown) => log('error', 'outbox_worker_error', errorFields(e)))
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  t.unref();
  return () => clearInterval(t);
}
