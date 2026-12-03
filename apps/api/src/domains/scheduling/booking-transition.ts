import type { BookingStatus } from '@hl/contracts';
import type { Tx } from '../../db/database.js';

/**
 * ADR-0018 §3: the scheduling domain owns `bookings` and `booking_status_events`. Another domain that moves a booking (the clinician's
 * check-in and no-show) calls this, inside its own transaction, after it has checked its own rules: the status change and its history
 * row are always written together, in one place.
 */
export async function recordBookingTransition(
  tx: Tx,
  t: { tenantId: string; bookingId: string; from: BookingStatus; to: BookingStatus; actorUserId: string },
): Promise<void> {
  await tx.query(`UPDATE app.bookings SET status = $2::app.booking_status, version = version + 1, updated_at = now() WHERE id = $1`, [t.bookingId, t.to]);
  await tx.query(
    `INSERT INTO app.booking_status_events (tenant_id, booking_id, from_status, to_status, actor_user_id) VALUES ($1,$2,$3,$4,$5)`,
    [t.tenantId, t.bookingId, t.from, t.to, t.actorUserId],
  );
}
