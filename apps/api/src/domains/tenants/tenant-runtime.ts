import { telemedicineAvailability } from '@hl/telemedicine';
import { effectiveFeatures, privateConfigSchema, publicBrandingSchema, type FeatureFlag, type PublicBranding } from '@hl/tenant-config';
import type { Modality } from '@hl/contracts';
import type { Env } from '../../config/env.js';
import type { Tx } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';

export interface TenantRuntime {
  version: number;
  branding: PublicBranding;
  features: Record<FeatureFlag, boolean>;
  timezone: string;
  country: string;
  currency: string;
}

/** Published config + server-side effective features (blocked integrations forced off). */
export async function tenantRuntime(tx: Tx, tenantId: string, env: Env): Promise<TenantRuntime> {
  const r = await tx.query<{ version: number; public_branding: unknown; private_config: unknown; timezone: string; country: string; currency: string }>(
    `SELECT c.version, c.public_branding, c.private_config, t.timezone, t.country, t.currency
     FROM app.tenant_config_versions c JOIN app.tenants t ON t.id = c.tenant_id
     WHERE c.tenant_id = $1 AND c.status = 'published'`,
    [tenantId],
  );
  const row = r.rows[0];
  if (!row) throw new ApiError('TENANT_UNAVAILABLE');
  const priv = privateConfigSchema.parse(row.private_config);
  return {
    version: row.version,
    branding: publicBrandingSchema.parse(row.public_branding),
    features: effectiveFeatures(priv, {
      telemedicine: telemedicineAvailability(env).available,
      payments: false,
      notifications: false,
      // Home services need location/coverage/fulfilment rules that do not exist yet.
      homeServices: false,
    }),
    timezone: row.timezone,
    country: row.country,
    currency: row.currency,
  };
}

/** Modalities exposed to patients. Disabled modules are not listed and cannot be booked. */
export function enabledModalities(f: Record<FeatureFlag, boolean>): Modality[] {
  const out: Modality[] = [];
  if (f.clinicVisits) out.push('clinic');
  if (f.telemedicine) out.push('video');
  if (f.homeServices) out.push('home_physician', 'home_nursing', 'home_physio', 'home_sample');
  return out;
}
