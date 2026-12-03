import { Controller, Get, Inject, Req } from '@nestjs/common';
import type { CurrentTenantResponse } from '@hl/contracts';
import { telemedicineAvailability } from '@hl/telemedicine';
import { effectiveFeatures, privateConfigSchema, publicBrandingSchema } from '@hl/tenant-config';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { Database, type Tx } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { requireTenant } from '../identity/index.js';

async function publishedConfig(tx: Tx, tenantId: string) {
  const r = await tx.query<{ version: number; public_branding: unknown; private_config: unknown }>(
    `SELECT version, public_branding, private_config FROM app.tenant_config_versions WHERE tenant_id = $1 AND status = 'published'`,
    [tenantId],
  );
  const row = r.rows[0];
  if (!row) throw new ApiError('TENANT_UNAVAILABLE');
  return { version: row.version, branding: publicBrandingSchema.parse(row.public_branding), priv: privateConfigSchema.parse(row.private_config) };
}

@Controller('api/v1/tenants')
export class TenantsController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Public branding for the verified host. Never returns private configuration or secret references. */
  @Get('current')
  async current(@Req() req: Request): Promise<CurrentTenantResponse> {
    const tenant = requireTenant(req);
    return this.db.withTenant({ tenantId: tenant.id }, async (tx) => {
      const t = await tx.query<{ slug: string; country: string; currency: string; timezone: string }>(
        'SELECT slug, country, currency, timezone FROM app.tenants WHERE id = $1',
        [tenant.id],
      );
      const cfg = await publishedConfig(tx, tenant.id);
      const row = t.rows[0]!;
      return {
        tenant: {
          slug: row.slug,
          country: row.country,
          currency: row.currency,
          timezone: row.timezone,
          configVersion: cfg.version,
          branding: cfg.branding,
          features: effectiveFeatures(cfg.priv, {
            telemedicine: telemedicineAvailability(this.env).available,
            payments: false,
            notifications: false,
            // Same overrides as tenantRuntime: home services need coverage/fulfilment rules that do not exist yet (GAP-04).
            homeServices: false,
          }),
        },
      };
    });
  }
}
