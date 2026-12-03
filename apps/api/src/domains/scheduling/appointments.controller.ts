import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  cancelRequestSchema,
  createAppointmentRequestSchema,
  rescheduleRequestSchema,
  versionedRequestSchema,
  type Appointment,
  type ServiceSummary,
} from '@hl/contracts';
import type { Request, Response } from 'express';
import { ENV, LIMITER, type Env } from '../../config/env.js';
import { Database, type Tx } from '../../db/database.js';
import { ApiError, fromPg } from '../../http/errors.js';
import type { SharedLimiter } from '../../http/rate-limit.js';
import { Surface } from '../../http/surface.js';
import { decodeCursor, encodeCursor } from '../../shared/cursor.js';
import { requireIdempotencyKey, withIdempotency } from '../../shared/idempotency.js';
import { retryOnDeadlock } from '../../shared/retry.js';
import { parse, taxOf, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { consentState } from '../consent/index.js';
import { requirePermission } from '../identity/index.js';
import { enqueue, enqueueReminder } from '../notifications/index.js';
import { enabledModalities, tenantRuntime } from '../tenants/index.js';
import { type BookingRow, PAGE, SQL_BOOKING_BY_ID, SQL_OWN_BOOKING, SQL_PAST, SQL_UPCOMING, toAppointment, withinPolicy } from './booking-read-model.js';

export const HOLD_MINUTES = 10; // proposed hold TTL (docs/phase-2-plan.md)
/** Max concurrent unexpired holds per patient. Owner decision 2026-11-28 (ADR-0007): one at a time. */
export const MAX_ACTIVE_HOLDS = 1;

@Controller('api/v1/appointments')
@Surface('patient')
export class AppointmentsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(LIMITER) private readonly limiter: SharedLimiter,
  ) {}

  /** Own bookings only (explicit predicate in addition to RLS). Keyset pagination. */
  @Get()
  async list(@Req() req: Request, @Query('scope') scope?: string, @Query('cursor') cursor?: string): Promise<{ items: Appointment[]; nextCursor: string | null }> {
    const actor = await requirePermission(req, this.db, 'booking.manage_own', 'booking');
    const upcoming = scope !== 'past';
    const c = decodeCursor(cursor);
    const limit = PAGE;
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => {
      const r = await tx.query<BookingRow>(upcoming ? SQL_UPCOMING : SQL_PAST,
        [c?.t ?? null, c?.id ?? null],
      );
      const rows = r.rows.slice(0, limit);
      const last = rows[rows.length - 1];
      return { items: rows.map(toAppointment), nextCursor: r.rows.length > limit && last ? encodeCursor(last.starts_at, last.id) : null };
    });
  }

  @Get(':id')
  async get(@Req() req: Request, @Param('id') id: string): Promise<Appointment> {
    const actor = await requirePermission(req, this.db, 'booking.manage_own', 'booking');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => {
      const r = await tx.query<BookingRow>(SQL_OWN_BOOKING, [id]);
      if (!r.rows[0]) throw new ApiError('NOT_FOUND');
      return toAppointment(r.rows[0]);
    });
  }

  /** F04 hold: validated against generated slots; exclusivity guaranteed by the exclusion constraint (AT03). */
  @Post()
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<Appointment> {
    const actor = await requirePermission(req, this.db, 'booking.manage_own', 'booking');
    const tenant = req.tenant!;
    if (!(await this.limiter.allow('booking', tenant.id, { kind: 'user', value: actor.userId }))) throw new ApiError('RATE_LIMITED');
    const key = requireIdempotencyKey(req.headers['idempotency-key']);
    const input = parse(createAppointmentRequestSchema, body);
    const out = await this.run(tenant.id, actor.userId, (tx) =>
      withIdempotency(tx, { tenantId: tenant.id, userId: actor.userId, operation: 'appointment.create', key, request: input }, async () => {
        const rt = await tenantRuntime(tx, tenant.id, this.env);
        const consent = await consentState(tx, tenant.id, actor.userId, rt.branding);
        if (!consent.bookingAllowed) throw new ApiError('CONSENT_REQUIRED');
        const pid = await tx.query<{ id: string | null }>('SELECT app.current_patient_id() AS id');
        const patientId = pid.rows[0]?.id;
        if (!patientId) throw new ApiError('CONFLICT');
        // Serialise this patient's holds, then cap unexpired holds.
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [`hold:${tenant.id}:${patientId}`]);
        const active = await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM app.bookings WHERE patient_id = $1 AND status = 'slot_held' AND hold_expires_at > now()`,
          [patientId],
        );
        if ((active.rows[0]?.n ?? 0) >= MAX_ACTIVE_HOLDS) throw new ApiError('HOLD_LIMIT');
        const s = await tx.query<{ modality: ServiceSummary['modality']; duration_minutes: number; price_minor: string; tax_rate_bp: number; currency: string; cancellation_hours: number }>(
          `SELECT modality, duration_minutes, price_minor, tax_rate_bp, currency, cancellation_hours FROM app.services WHERE id = $1 AND status = 'active'`,
          [input.serviceId],
        );
        const svc = s.rows[0];
        if (!svc || !enabledModalities(rt.features).includes(svc.modality)) throw new ApiError('NOT_FOUND');
        if (svc.currency !== rt.currency) throw new ApiError('INTERNAL');
        await tx.query('SELECT app.expire_stale_holds()');
        // The requested start must be a currently free, generated slot for this provider and service.
        // D-22: the branch comes from the slot (the clinician's working period), never from the client.
        const slot = await tx.query<{ starts_at: Date; ends_at: Date; branch_id: string }>(
          `SELECT starts_at, ends_at, branch_id FROM app.available_slots($1, (($3::timestamptz AT TIME ZONE $4))::date, 1)
           WHERE provider_id = $2 AND starts_at = $3::timestamptz`,
          [input.serviceId, input.providerId, input.startsAt, rt.timezone],
        );
        const sl = slot.rows[0];
        if (!sl) throw new ApiError('SLOT_UNAVAILABLE');
        const price = Number(svc.price_minor);
        const ins = await tx.query<{ id: string }>(
          `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, payment_status, hold_expires_at,
             price_minor, tax_minor, currency, cancellation_hours, created_by, branch_id)
           VALUES ($1,$2,$3,$4,$5,$6,'slot_held','not_required', now() + make_interval(mins => $7), $8,$9,$10,$11,$12,$13) RETURNING id`,
          [tenant.id, patientId, input.providerId, input.serviceId, sl.starts_at, sl.ends_at, HOLD_MINUTES, price, taxOf(price, svc.tax_rate_bp),
           svc.currency, svc.cancellation_hours, actor.userId, sl.branch_id],
        );
        const id = ins.rows[0]!.id;
        await tx.query(`INSERT INTO app.booking_status_events (tenant_id, booking_id, from_status, to_status, actor_user_id) VALUES ($1,$2,NULL,'slot_held',$3)`, [tenant.id, id, actor.userId]);
        await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: 'booking.hold', resourceType: 'booking', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        return { status: 201, body: await this.load(tx, id) };
      }),
    );
    res.status(out.status);
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.body;
  }

  @Post(':id/confirm')
  @HttpCode(200)
  async confirm(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string, @Body() body: unknown): Promise<Appointment> {
    const actor = await requirePermission(req, this.db, 'booking.manage_own', 'booking');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const key = requireIdempotencyKey(req.headers['idempotency-key']);
    const input = parse(versionedRequestSchema, body);
    const tenant = req.tenant!;
    const out = await this.run(tenant.id, actor.userId, (tx) =>
      withIdempotency(tx, { tenantId: tenant.id, userId: actor.userId, operation: `appointment.confirm:${id}`, key, request: input }, async () => {
        const b = await this.lockOwn(tx, id);
        if (b.version !== input.version) throw new ApiError('STALE_VERSION');
        if (b.status !== 'slot_held') throw new ApiError('INVALID_TRANSITION');
        // Consent may have been withdrawn during the hold: re-check at confirmation (security review LOW).
        const rt = await tenantRuntime(tx, tenant.id, this.env);
        if (!(await consentState(tx, tenant.id, actor.userId, rt.branding)).bookingAllowed) throw new ApiError('CONSENT_REQUIRED');
        if (!b.hold_expires_at || b.hold_expires_at.getTime() <= Date.now()) throw new ApiError('SLOT_UNAVAILABLE');
        // Payments are not enabled for any tenant: confirmation never depends on a payment redirect (AT11).
        await this.transition(tx, tenant.id, actor.userId, id, 'slot_held', 'confirmed', null);
        const payload = { bookingId: id, patientUserId: b.patient_user_id, startsAt: b.starts_at.toISOString(), version: b.version + 1 };
        await enqueue(tx, tenant.id, 'booking.confirmed', payload);
        await enqueueReminder(tx, tenant.id, payload);
        await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: 'booking.confirm', resourceType: 'booking', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        return { status: 200, body: await this.load(tx, id) };
      }),
    );
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.body;
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string, @Body() body: unknown): Promise<Appointment> {
    const actor = await requirePermission(req, this.db, 'booking.manage_own', 'booking');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const input = parse(cancelRequestSchema, body);
    const tenant = req.tenant!;
    return this.optionallyIdempotent(req, res, tenant.id, actor.userId, `appointment.cancel:${id}`, input, async (tx) => {
      const b = await this.lockOwn(tx, id);
      if (b.version !== input.version) throw new ApiError('STALE_VERSION');
      if (b.status !== 'slot_held' && b.status !== 'confirmed') throw new ApiError('INVALID_TRANSITION');
      if (b.status === 'confirmed' && !withinPolicy(b)) throw new ApiError('POLICY_WINDOW');
      await this.transition(tx, tenant.id, actor.userId, id, b.status, 'cancelled', input.reason);
      if (b.status === 'confirmed') {
        await enqueue(tx, tenant.id, 'booking.cancelled', { bookingId: id, patientUserId: b.patient_user_id, startsAt: b.starts_at.toISOString(), version: b.version + 1 });
      }
      await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: 'booking.cancel', resourceType: 'booking', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
      return this.load(tx, id);
    });
  }

  /** Same booking, new time. Optimistic concurrency + exclusion constraint prevent conflicting moves. */
  @Post(':id/reschedule')
  @HttpCode(200)
  async reschedule(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Param('id') id: string, @Body() body: unknown): Promise<Appointment> {
    const actor = await requirePermission(req, this.db, 'booking.manage_own', 'booking');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const input = parse(rescheduleRequestSchema, body);
    const tenant = req.tenant!;
    return this.optionallyIdempotent(req, res, tenant.id, actor.userId, `appointment.reschedule:${id}`, input, async (tx) => {
      const rt = await tenantRuntime(tx, tenant.id, this.env);
      const b = await this.lockOwn(tx, id);
      if (b.version !== input.version) throw new ApiError('STALE_VERSION');
      if (b.status !== 'confirmed') throw new ApiError('INVALID_TRANSITION');
      if (!withinPolicy(b)) throw new ApiError('POLICY_WINDOW');
      await tx.query('SELECT app.expire_stale_holds()');
      const slot = await tx.query<{ starts_at: Date; ends_at: Date; branch_id: string }>(
        `SELECT starts_at, ends_at, branch_id FROM app.available_slots($1, (($3::timestamptz AT TIME ZONE $4))::date, 1)
         WHERE provider_id = $2 AND starts_at = $3::timestamptz`,
        [b.service_id, b.provider_id, input.startsAt, rt.timezone],
      );
      const sl = slot.rows[0];
      if (!sl) throw new ApiError('SLOT_UNAVAILABLE');
      // D-22: the new time may be at another branch of the same clinician; the booking follows the slot.
      await tx.query(
        `UPDATE app.bookings SET starts_at = $2, ends_at = $3, branch_id = $5, version = version + 1, updated_at = now() WHERE id = $1 AND version = $4`,
        [id, sl.starts_at, sl.ends_at, input.version, sl.branch_id],
      );
      await tx.query(
        `INSERT INTO app.booking_status_events (tenant_id, booking_id, from_status, to_status, actor_user_id, reason) VALUES ($1,$2,'confirmed','confirmed',$3,'rescheduled')`,
        [tenant.id, id, actor.userId],
      );
      const payload = { bookingId: id, patientUserId: b.patient_user_id, startsAt: sl.starts_at.toISOString(), version: input.version + 1 };
      await enqueue(tx, tenant.id, 'booking.rescheduled', payload);
      await enqueueReminder(tx, tenant.id, payload);
      await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: 'booking.reschedule', resourceType: 'booking', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
      return this.load(tx, id);
    });
  }

  // ---- helpers ----
  /**
   * Lost-response reconciliation (ADR-0010 §5, gate 3b-11): with an Idempotency-Key, a retry of a committed cancel or
   * reschedule replays the stored result instead of failing STALE_VERSION; without one, optimistic concurrency applies.
   */
  private async optionallyIdempotent(
    req: Request,
    res: Response,
    tenantId: string,
    userId: string,
    operation: string,
    input: unknown,
    fn: (tx: Tx) => Promise<Appointment>,
  ): Promise<Appointment> {
    const header = req.headers['idempotency-key'];
    if (header === undefined) return this.run(tenantId, userId, fn);
    const key = requireIdempotencyKey(header);
    const out = await this.run(tenantId, userId, (tx) =>
      withIdempotency(tx, { tenantId, userId, operation, key, request: input }, async () => ({ status: 200, body: await fn(tx) })),
    );
    if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return out.body;
  }

  private async run<T>(tenantId: string, userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      // Concurrent writes of overlapping bookings can deadlock in the exclusion check: retry the whole transaction once.
      return await retryOnDeadlock(() => this.db.withTenant({ tenantId, userId }, fn));
    } catch (e) {
      throw fromPg(e) ?? e;
    }
  }

  private async lockOwn(tx: Tx, id: string) {
    const r = await tx.query<{ status: Appointment['status']; version: number; starts_at: Date; hold_expires_at: Date | null; cancellation_hours: number;
      service_id: string; provider_id: string; patient_user_id: string }>(
      `SELECT b.status, b.version, b.starts_at, b.hold_expires_at, b.cancellation_hours, b.service_id, b.provider_id, pt.user_id AS patient_user_id
       FROM app.bookings b JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id
       WHERE b.id = $1 AND b.patient_id = app.current_patient_id() FOR UPDATE OF b`,
      [id],
    );
    if (!r.rows[0]) throw new ApiError('NOT_FOUND');
    return r.rows[0];
  }

  private async transition(tx: Tx, tenantId: string, userId: string, id: string, from: string, to: string, reason: string | null) {
    const u = await tx.query(
      `UPDATE app.bookings SET status = $3::app.booking_status, version = version + 1, updated_at = now(),
         cancel_reason = COALESCE($4::text, cancel_reason),
         hold_expires_at = CASE WHEN $3::app.booking_status = 'slot_held' THEN hold_expires_at ELSE NULL END
       WHERE id = $1 AND status = $2::app.booking_status`,
      [id, from, to, reason],
    );
    if (u.rowCount !== 1) throw new ApiError('STALE_VERSION');
    await tx.query(
      `INSERT INTO app.booking_status_events (tenant_id, booking_id, from_status, to_status, actor_user_id, reason)
       VALUES ($1,$2,$3::app.booking_status,$4::app.booking_status,$5,$6)`,
      [tenantId, id, from, to, userId, reason],
    );
  }

  private async load(tx: Tx, id: string): Promise<Appointment> {
    const r = await tx.query<BookingRow>(SQL_BOOKING_BY_ID, [id]);
    return toAppointment(r.rows[0]!);
  }
}
