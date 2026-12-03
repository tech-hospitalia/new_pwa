import { Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import type { PrivacyRequest } from '@hl/contracts';
import type { Request, Response } from 'express';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { LIMITER } from '../../config/env.js';
import type { SharedLimiter } from '../../http/rate-limit.js';
import { Surface } from '../../http/surface.js';
import { guarded } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';
import { toPrivacyRequest, type PrivacyRow } from './privacy.js';


const SQL_OWN_REQUESTS = `SELECT r.id, r.kind, r.status, r.created_at, r.acknowledged_at, r.closed_at, r.resolution
  FROM app.privacy_requests r WHERE r.user_id = $1 ORDER BY r.created_at DESC`;

/**
 * F10 on the patient host: own data export (JSON download) and erasure requests. Everything is the caller's own data
 * (explicit predicates in addition to RLS); clinical content only as already released to the patient.
 */
@Controller('api/v1/patients/me')
@Surface('patient')
export class PrivacyController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(LIMITER) private readonly limiter: SharedLimiter,
  ) {}

  @Get('export')
  async export(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const actor = await requirePermission(req, this.db, 'profile.read_own', 'privacy');
    const tenantId = req.tenant!.id;
    if (!(await this.limiter.allow('export', tenantId, { kind: 'user', value: actor.userId }))) throw new ApiError('RATE_LIMITED');
    const data = await this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
      const profile = (
        await tx.query<{ given_name: string; family_name: string; preferred_locale: string; created_at: Date }>(
          'SELECT given_name, family_name, preferred_locale, created_at FROM app.patients WHERE user_id = $1',
          [actor.userId],
        )
      ).rows[0];
      if (!profile) throw new ApiError('NOT_FOUND');
      const consents = await tx.query<{ purpose: string; version: string; decision: string; decided_at: Date }>(
        'SELECT purpose, version, decision, decided_at FROM app.consents WHERE user_id = $1 ORDER BY decided_at, id',
        [actor.userId],
      );
      const appointments = await tx.query<{ id: string; status: string; starts_at: Date; ends_at: Date; name_en: string; name_ar: string; price_minor: string; tax_minor: string; currency: string }>(
        `SELECT b.id, b.status, b.starts_at, b.ends_at, s.name_en, s.name_ar, b.price_minor, b.tax_minor, b.currency
         FROM app.bookings b JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id
         WHERE b.patient_id = app.current_patient_id() ORDER BY b.starts_at`,
      );
      const summaries = await tx.query<{ booking_id: string; note: string; signed_at: Date; released_at: Date; addenda: unknown }>(
        `SELECT e.booking_id, e.note, e.signed_at, e.released_at,
                COALESCE((SELECT json_agg(json_build_object('body', a.body, 'releasedAt', a.released_at) ORDER BY a.created_at)
                          FROM app.encounter_addenda a WHERE a.encounter_id = e.id AND a.released_at IS NOT NULL), '[]') AS addenda
         FROM app.encounters e
         WHERE e.patient_id = app.current_patient_id() AND e.released_at IS NOT NULL AND e.status IN ('signed', 'amended')
         ORDER BY e.signed_at`,
      );
      const notifications = await tx.query<{ template_key: string; channel: string; status: string; created_at: Date }>(
        'SELECT template_key, channel, status, created_at FROM app.notifications WHERE user_id = $1 ORDER BY created_at',
        [actor.userId],
      );
      const prefs = (await tx.query('SELECT email, sms, reminders FROM app.notification_preferences WHERE user_id = $1', [actor.userId])).rows[0] ?? {
        email: false,
        sms: false,
        reminders: true,
      };
      const requests = await tx.query<PrivacyRow>(SQL_OWN_REQUESTS, [actor.userId]);
      await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'privacy.export', resourceType: 'patient', resourceId: actor.userId, result: 'allowed', correlationId: req.correlationId! });
      return {
        exportedAt: new Date().toISOString(),
        profile: { givenName: profile.given_name, familyName: profile.family_name, preferredLocale: profile.preferred_locale, createdAt: profile.created_at.toISOString() },
        consents: consents.rows.map((c) => ({ purpose: c.purpose, version: c.version, decision: c.decision, decidedAt: c.decided_at.toISOString() })),
        appointments: appointments.rows.map((a) => ({
          id: a.id,
          status: a.status,
          startsAt: a.starts_at.toISOString(),
          endsAt: a.ends_at.toISOString(),
          service: { ar: a.name_ar, en: a.name_en },
          priceMinor: Number(a.price_minor),
          taxMinor: Number(a.tax_minor),
          currency: a.currency,
        })),
        visitSummaries: summaries.rows.map((e) => ({ appointmentId: e.booking_id, note: e.note, signedAt: e.signed_at.toISOString(), releasedAt: e.released_at.toISOString(), addenda: e.addenda })),
        notifications: notifications.rows.map((n) => ({ template: n.template_key, channel: n.channel, status: n.status, createdAt: n.created_at.toISOString() })),
        notificationPreferences: prefs,
        privacyRequests: requests.rows.map(toPrivacyRequest),
      };
    });
    res.setHeader('Content-Disposition', `attachment; filename="my-data-${data.exportedAt.slice(0, 10)}.json"`);
    return data;
  }

  @Get('erasure-requests')
  async list(@Req() req: Request): Promise<{ items: PrivacyRequest[] }> {
    const actor = await requirePermission(req, this.db, 'profile.read_own', 'privacy');
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => ({
      items: (await tx.query<PrivacyRow>(SQL_OWN_REQUESTS, [actor.userId])).rows.map(toPrivacyRequest),
    }));
  }

  /** One open request at a time (CONFLICT otherwise). Execution is a manual, counsel-reviewed step (retention duties). */
  @Post('erasure-requests')
  @HttpCode(201)
  async request(@Req() req: Request): Promise<PrivacyRequest> {
    const actor = await requirePermission(req, this.db, 'profile.update_own', 'privacy');
    const tenantId = req.tenant!.id;
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const r = await tx.query<PrivacyRow>(
          `INSERT INTO app.privacy_requests AS r (tenant_id, user_id, kind) VALUES ($1, $2, 'erasure')
           RETURNING r.id, r.kind, r.status, r.created_at, r.acknowledged_at, r.closed_at, r.resolution`,
          [tenantId, actor.userId],
        );
        const row = r.rows[0]!;
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'privacy.erasure_request', resourceType: 'privacy_request', resourceId: row.id, result: 'allowed', correlationId: req.correlationId! });
        return toPrivacyRequest(row);
      }),
    );
  }
}
