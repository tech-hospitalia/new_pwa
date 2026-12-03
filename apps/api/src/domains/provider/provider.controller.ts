import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import { versionedRequestSchema, type BookingStatus } from '@hl/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { guarded, parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';
import { recordBookingTransition } from '../scheduling/index.js';

@Controller('api/v1/provider')
@Surface('provider')
export class ProviderController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get('schedule')
  async schedule(@Req() req: Request, @Query('from') from?: string, @Query('days') days?: string) {
    const actor = await requirePermission(req, this.db, 'schedule.read_assigned', 'schedule');
    const q = parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), days: z.coerce.number().int().min(1).max(31).default(7) }), { from, days });
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => {
      const tz = (await tx.query<{ timezone: string }>('SELECT timezone FROM app.tenants WHERE id = $1', [req.tenant!.id])).rows[0]!.timezone;
      const r = await tx.query<{ id: string; status: BookingStatus; starts_at: Date; ends_at: Date; version: number; name_ar: string; name_en: string;
        modality: string; given_name: string; family_name: string }>(
        `SELECT b.id, b.status, b.starts_at, b.ends_at, b.version, s.name_ar, s.name_en, s.modality, pt.given_name, pt.family_name
         FROM app.bookings b
         JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id
         JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id
         WHERE b.provider_id = app.current_provider_id()
           AND b.status IN ('confirmed','checked_in','in_progress','service_delivered','completed','no_show')
           AND b.starts_at >= ($1::date::timestamp AT TIME ZONE $3)
           AND b.starts_at < (($1::date + $2::int)::timestamp AT TIME ZONE $3)
         ORDER BY b.starts_at, b.id`,
        [q.from, q.days, tz],
      );
      return {
        items: r.rows.map((b) => ({
          id: b.id,
          status: b.status,
          startsAt: b.starts_at.toISOString(),
          endsAt: b.ends_at.toISOString(),
          version: b.version,
          service: { name: { ar: b.name_ar, en: b.name_en }, modality: b.modality },
          patient: { givenName: b.given_name, familyName: b.family_name },
        })),
      };
    });
  }

  @Post('appointments/:id/check-in')
  @HttpCode(200)
  async checkIn(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.providerTransition(req, id, body, 'confirmed', 'checked_in');
  }

  @Post('appointments/:id/no-show')
  @HttpCode(200)
  async noShow(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return this.providerTransition(req, id, body, 'confirmed', 'no_show');
  }

  private async providerTransition(req: Request, id: string, body: unknown, from: BookingStatus, to: BookingStatus) {
    const actor = await requirePermission(req, this.db, 'schedule.read_assigned', 'booking');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const input = parse(versionedRequestSchema, body);
    const tenantId = req.tenant!.id;
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const r = await tx.query<{ status: BookingStatus; version: number; starts_at: Date; ends_at: Date }>(
          `SELECT status, version, starts_at, ends_at FROM app.bookings WHERE id = $1 AND provider_id = app.current_provider_id() FOR UPDATE`,
          [id],
        );
        const b = r.rows[0];
        if (!b) throw new ApiError('NOT_FOUND');
        if (b.version !== input.version) throw new ApiError('STALE_VERSION');
        if (b.status !== from) throw new ApiError('INVALID_TRANSITION');
        const now = Date.now();
        // Check-in window: 2h before start until end. No-show only after start + 15 min.
        if (to === 'checked_in' && (now < b.starts_at.getTime() - 2 * 3_600_000 || now > b.ends_at.getTime())) throw new ApiError('POLICY_WINDOW');
        if (to === 'no_show' && now < b.starts_at.getTime() + 15 * 60_000) throw new ApiError('POLICY_WINDOW');
        await recordBookingTransition(tx, { tenantId, bookingId: id, from, to, actorUserId: actor.userId });
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: `booking.${to}`, resourceType: 'booking', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        return { id, status: to, version: b.version + 1 };
      }),
    );
  }
}
