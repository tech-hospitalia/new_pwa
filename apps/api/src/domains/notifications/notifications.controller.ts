import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import { notificationPreferencesUpdateSchema, type NotificationPreferences } from '@hl/contracts';
import type { Request } from 'express';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { guarded, parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requireActor, requirePermission } from '../identity/index.js';

@Controller('api/v1/notifications')
@Surface('patient')
export class NotificationsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  /** F09: own channel choices. In-app is always on (transactional record); email/SMS opt-in; reminders optional. */
  @Get('preferences')
  async preferences(@Req() req: Request): Promise<NotificationPreferences> {
    const actor = await requirePermission(req, this.db, 'profile.read_own', 'notification_preferences');
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ email: boolean; sms: boolean; reminders: boolean; version: number }>(
        'SELECT email, sms, reminders, version FROM app.notification_preferences WHERE user_id = $1',
        [actor.userId],
      );
      const p = r.rows[0] ?? { email: false, sms: false, reminders: true, version: 1 };
      return { inApp: true, ...p, externalChannelsAvailable: false };
    });
  }

  @Put('preferences')
  @HttpCode(200)
  async updatePreferences(@Req() req: Request, @Body() body: unknown): Promise<NotificationPreferences> {
    const actor = await requirePermission(req, this.db, 'profile.update_own', 'notification_preferences');
    const input = parse(notificationPreferencesUpdateSchema, body);
    const tenantId = req.tenant!.id;
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const existing = await tx.query<{ version: number }>('SELECT version FROM app.notification_preferences WHERE user_id = $1 FOR UPDATE', [actor.userId]);
        const current = existing.rows[0]?.version ?? 1;
        if (current !== input.version) throw new ApiError('STALE_VERSION');
        if (existing.rows[0]) {
          await tx.query(
            'UPDATE app.notification_preferences SET email = $2, sms = $3, reminders = $4, version = version + 1, updated_at = now() WHERE user_id = $1',
            [actor.userId, input.email, input.sms, input.reminders],
          );
        } else {
          await tx.query(
            `INSERT INTO app.notification_preferences (tenant_id, user_id, email, sms, reminders) VALUES ($1, $2, $3, $4, $5)`,
            [tenantId, actor.userId, input.email, input.sms, input.reminders],
          );
          await tx.query('UPDATE app.notification_preferences SET version = 2 WHERE user_id = $1', [actor.userId]);
        }
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'notification_preferences.update', resourceType: 'notification_preferences', resourceId: actor.userId, result: 'allowed', correlationId: req.correlationId! });
        return { inApp: true, email: input.email, sms: input.sms, reminders: input.reminders, version: input.version + 1, externalChannelsAvailable: false };
      }),
    );
  }

  @Get('me')
  async me(@Req() req: Request) {
    const actor = requireActor(req);
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ id: string; template_key: string; booking_id: string | null; created_at: Date; read_at: Date | null }>(
        `SELECT id, template_key, booking_id, created_at, read_at FROM app.notifications
         WHERE user_id = $1 AND channel = 'in_app' ORDER BY created_at DESC, id DESC LIMIT 20`,
        [actor.userId],
      );
      return { items: r.rows.map((n) => ({ id: n.id, templateKey: n.template_key, bookingId: n.booking_id, createdAt: n.created_at.toISOString(), read: n.read_at !== null })) };
    });
  }

  @Post(':id/read')
  @HttpCode(204)
  async read(@Req() req: Request, @Param('id') id: string): Promise<void> {
    const actor = requireActor(req);
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    // Own notifications only (explicit predicate in addition to RLS); anything else is the same non-enumerating 404.
    const r = await this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, (tx) =>
      tx.query('UPDATE app.notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2', [id, actor.userId]),
    );
    if (r.rowCount !== 1) throw new ApiError('NOT_FOUND');
  }
}
