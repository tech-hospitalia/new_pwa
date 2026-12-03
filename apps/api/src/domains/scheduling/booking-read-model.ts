import type { Appointment } from '@hl/contracts';

export interface BookingRow {
  id: string;
  status: Appointment['status'];
  payment_status: string;
  starts_at: Date;
  ends_at: Date;
  hold_expires_at: Date | null;
  price_minor: string;
  tax_minor: string;
  currency: string;
  cancellation_hours: number;
  version: number;
  service_id: string;
  name_ar: string;
  name_en: string;
  modality: Appointment['service']['modality'];
  location_ar: string;
  location_en: string;
  provider_id: string;
  display_name_ar: string;
  display_name_en: string;
  patient_user_id: string;
  branch_id: string;
  branch_name_ar: string;
  branch_name_en: string;
}

const BOOKING_SELECT = `SELECT b.id, b.status, b.payment_status, b.starts_at, b.ends_at, b.hold_expires_at, b.price_minor, b.tax_minor, b.currency,
  b.cancellation_hours, b.version, s.id AS service_id, s.name_ar, s.name_en, s.modality, s.location_ar, s.location_en,
  p.id AS provider_id, p.display_name_ar, p.display_name_en, pt.user_id AS patient_user_id,
  br.id AS branch_id, br.name_ar AS branch_name_ar, br.name_en AS branch_name_en
  FROM app.bookings b
  JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id
  JOIN app.providers p ON p.tenant_id = b.tenant_id AND p.id = b.provider_id
  JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id
  JOIN app.branches br ON br.tenant_id = b.tenant_id AND br.id = b.branch_id`;


// Fully composed SQL. Interpolations below are compile-time constant fragments only — never request data.
export const PAGE = 20;
export const SQL_UPCOMING = `${BOOKING_SELECT}
  WHERE b.patient_id = app.current_patient_id()
    AND b.ends_at >= now() AND b.status IN ('slot_held','payment_pending','confirmed','checked_in','in_progress')
    AND ($1::timestamptz IS NULL OR (b.starts_at, b.id) > ($1::timestamptz, $2::uuid))
  ORDER BY b.starts_at ASC, b.id ASC LIMIT ${PAGE + 1}`;
export const SQL_PAST = `${BOOKING_SELECT}
  WHERE b.patient_id = app.current_patient_id()
    AND (b.ends_at < now() OR b.status IN ('service_delivered','completed','cancelled','no_show','expired'))
    AND ($1::timestamptz IS NULL OR (b.starts_at, b.id) < ($1::timestamptz, $2::uuid))
  ORDER BY b.starts_at DESC, b.id DESC LIMIT ${PAGE + 1}`;
export const SQL_OWN_BOOKING = `${BOOKING_SELECT} WHERE b.id = $1 AND b.patient_id = app.current_patient_id()`;
export const SQL_BOOKING_BY_ID = `${BOOKING_SELECT} WHERE b.id = $1`;

export function withinPolicy(b: { starts_at: Date; cancellation_hours: number }, now = Date.now()): boolean {
  return now <= b.starts_at.getTime() - b.cancellation_hours * 3_600_000;
}

export function toAppointment(b: BookingRow): Appointment {
  const active = b.status === 'confirmed';
  return {
    id: b.id,
    status: b.status,
    paymentStatus: b.payment_status,
    startsAt: b.starts_at.toISOString(),
    endsAt: b.ends_at.toISOString(),
    holdExpiresAt: b.hold_expires_at?.toISOString() ?? null,
    priceMinor: Number(b.price_minor),
    taxMinor: Number(b.tax_minor),
    currency: b.currency,
    cancellationHours: b.cancellation_hours,
    version: b.version,
    service: { id: b.service_id, name: { ar: b.name_ar, en: b.name_en }, modality: b.modality, location: { ar: b.location_ar, en: b.location_en } },
    provider: { id: b.provider_id, displayName: { ar: b.display_name_ar, en: b.display_name_en } },
    branch: { id: b.branch_id, name: { ar: b.branch_name_ar, en: b.branch_name_en } },
    canCancel: b.status === 'slot_held' || (active && withinPolicy(b)),
    canReschedule: active && withinPolicy(b),
  };
}
