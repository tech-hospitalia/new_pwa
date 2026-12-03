import { Controller, Get, Inject, Req } from '@nestjs/common';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { Database } from '../../db/database.js';
import { requireTenant } from '../identity/index.js';

/**
 * D-47 (D-43 (b)): may this tenant's PWA update to the release under review? Yes only when the tenant's clinical owner has accepted
 * that release (D-24). Any surface, no session: the patient app's service worker route asks before serving a worker. The answer
 * is a single boolean for the request's own verified tenant host. With no release under review there is nothing to gate.
 */
@Controller('api/v1/release')
export class ReleaseUpdateGateController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(Database) private readonly db: Database,
  ) {}

  @Get('status')
  async status(@Req() req: Request): Promise<{ updateAllowed: boolean }> {
    const tenant = requireTenant(req);
    const releaseId = this.env.RELEASE_ID;
    if (!releaseId) return { updateAllowed: true };
    const r = await this.db.withTenant({ tenantId: tenant.id }, (tx) =>
      tx.query<{ allowed: boolean }>('SELECT app.release_update_allowed($1) AS allowed', [releaseId]),
    );
    return { updateAllowed: r.rows[0]?.allowed === true };
  }
}
