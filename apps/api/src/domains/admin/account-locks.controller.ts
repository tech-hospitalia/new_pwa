import { Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { LIMITER } from '../../config/env.js';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import type { SharedLimiter } from '../../http/rate-limit.js';
import { Surface } from '../../http/surface.js';
import { guarded, parse, uuid } from '../../shared/validation.js';
import { auditDenial, auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';
import { STEP_UP_WINDOW_MS } from '../release/index.js';

/**
 * ADR-0015 slice 2: sign-in-rate account locks on this tenant. A tenant admin sees the open locks (internal ids and times only, no contact
 * details) and lifts one. Lifting needs a fresh sign-in (step-up, the D-24 window) and is audited, allowed or denied. RLS limits both the
 * read and the update to tenant admins of the same tenant; another tenant's lock is simply not found.
 */
@Controller('api/v1/admin/accounts')
@Surface('admin')
export class AccountLocksController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(LIMITER) private readonly limiter: SharedLimiter,
  ) {}

  @Get('locked')
  @Header('Cache-Control', 'no-store')
  async locked(@Req() req: Request) {
    const actor = await requirePermission(req, this.db, 'account.unlock', 'account');
    const tenantId = req.tenant!.id;
    const rows = await this.db.withTenant({ tenantId, userId: actor.userId }, (tx) =>
      tx.query<{ user_id: string; reason: string; locked_at: Date; expires_at: Date | null }>(
        `SELECT user_id, reason, locked_at, expires_at FROM app.account_locks
          WHERE unlocked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
          ORDER BY locked_at DESC LIMIT 200`,
      ),
    );
    return {
      items: rows.rows.map((r) => ({ userId: r.user_id, reason: r.reason, lockedAt: r.locked_at.toISOString(), expiresAt: r.expires_at?.toISOString() ?? null })),
    };
  }

  @Post(':userId/unlock')
  @HttpCode(204)
  @Header('Cache-Control', 'no-store')
  async unlock(@Req() req: Request, @Param('userId') raw: string): Promise<void> {
    const actor = await requirePermission(req, this.db, 'account.unlock', 'account');
    const userId = parse(uuid, raw);
    const tenantId = req.tenant!.id;
    if (Date.now() - actor.authenticatedAt.getTime() > STEP_UP_WINDOW_MS) {
      await auditDenial(this.db, { tenantId, actorUserId: actor.userId, action: 'auth.account_unlocked', resourceType: 'account', resourceId: userId, purpose: 'step_up_required', result: 'denied', correlationId: req.correlationId! });
      throw new ApiError('STEP_UP_REQUIRED');
    }
    const done = await guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const r = await tx.query(
          `UPDATE app.account_locks SET unlocked_at = now(), unlocked_by = $2
            WHERE user_id = $1 AND unlocked_at IS NULL AND (expires_at IS NULL OR expires_at > now())`,
          [userId, actor.userId],
        );
        if (r.rowCount !== 1) return false;
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'auth.account_unlocked', resourceType: 'account', resourceId: userId, purpose: 'admin_unlock', result: 'allowed', correlationId: req.correlationId! });
        return true;
      }),
    );
    if (!done) throw new ApiError('NOT_FOUND');
    // Restart the per-account counter, or the next sign-in would lock the account again at once.
    await this.limiter.reset('account_signin', tenantId, { kind: 'user', value: userId });
  }
}
