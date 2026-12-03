import { Body, Controller, Get, Inject, Post, Req } from '@nestjs/common';
import { consentDecisionRequestSchema, type ConsentState } from '@hl/contracts';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { Database } from '../../db/database.js';
import { Surface } from '../../http/surface.js';
import { parse } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requireActor, requirePermission } from '../identity/index.js';
import { tenantRuntime } from '../tenants/index.js';
import { consentState, currentVersions } from './consent.service.js';

@Controller('api/v1/consents')
@Surface('patient')
export class ConsentController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(ENV) private readonly env: Env) {}

  @Get('me')
  async me(@Req() req: Request): Promise<ConsentState> {
    const actor = requireActor(req);
    const tenant = req.tenant!;
    return this.db.withTenant({ tenantId: tenant.id, userId: actor.userId }, async (tx) => {
      const rt = await tenantRuntime(tx, tenant.id, this.env);
      return consentState(tx, tenant.id, actor.userId, rt.branding);
    });
  }

  /** Append-only decisions; version is always the tenant's current published version. */
  @Post()
  async decide(@Req() req: Request, @Body() body: unknown): Promise<ConsentState> {
    const actor = await requirePermission(req, this.db, 'consent.manage_own', 'consent');
    const input = parse(consentDecisionRequestSchema, body);
    const tenant = req.tenant!;
    return this.db.withTenant({ tenantId: tenant.id, userId: actor.userId }, async (tx) => {
      const rt = await tenantRuntime(tx, tenant.id, this.env);
      const versions = currentVersions(rt.branding);
      for (const d of input.decisions) {
        await tx.query(
          `INSERT INTO app.consents (tenant_id, user_id, purpose, version, decision, actor_user_id) VALUES ($1,$2,$3,$4,$5,$2)`,
          [tenant.id, actor.userId, d.purpose, versions[d.purpose], d.decision],
        );
        await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: `consent.${d.decision}`, resourceType: 'consent', resourceId: d.purpose, purpose: versions[d.purpose], result: 'allowed', correlationId: req.correlationId! });
      }
      return consentState(tx, tenant.id, actor.userId, rt.branding);
    });
  }
}
