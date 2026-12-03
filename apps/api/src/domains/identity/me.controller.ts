import { Controller, Get, Inject, Req } from '@nestjs/common';
import type { MeResponse } from '@hl/contracts';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { Database } from '../../db/database.js';
import { requireActor } from './guards.js';

@Controller('api/v1')
export class MeController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Get('me')
  async me(@Req() req: Request): Promise<MeResponse> {
    const actor = requireActor(req);
    const tenant = req.tenant!;
    return this.db.withTenant({ tenantId: tenant.id, userId: actor.userId }, async (tx) => {
      const p = await tx.query<{ id: string; given_name: string; family_name: string; preferred_locale: 'ar' | 'en'; created_at: Date; version: number }>(
        'SELECT id, given_name, family_name, preferred_locale, created_at, version FROM app.patients WHERE user_id = $1',
        [actor.userId],
      );
      const row = p.rows[0];
      return {
        user: { id: actor.userId, roles: actor.roles },
        patient: row
          ? { id: row.id, givenName: row.given_name, familyName: row.family_name, preferredLocale: row.preferred_locale, createdAt: row.created_at.toISOString(), version: row.version }
          : null,
        csrfToken: req.csrfToken!,
      };
    });
  }
}
