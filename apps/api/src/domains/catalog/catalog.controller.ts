import { Controller, Get, Inject, Param, Query, Req } from '@nestjs/common';
import { availabilityQuerySchema, listServicesQuerySchema, type Branch, type ServiceDetail, type ServiceSummary, type Slot } from '@hl/contracts';
import type { Request } from 'express';
import { ENV, LIMITER, type Env } from '../../config/env.js';
import { Database, type Tx } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import type { SharedLimiter } from '../../http/rate-limit.js';
import { Surface } from '../../http/surface.js';
import { parse, taxOf, uuid } from '../../shared/validation.js';
import { requireTenant } from '../identity/index.js';
import { enabledModalities, tenantRuntime } from '../tenants/index.js';
import { SQL_BRANCHES_ACTIVE, toBranch, type BranchRow } from './branches.js';


interface ServiceRow {
  id: string;
  code: string;
  name_ar: string;
  name_en: string;
  category: string;
  modality: ServiceSummary['modality'];
  duration_minutes: number;
  price_minor: string;
  tax_rate_bp: number;
  currency: string;
  cancellation_hours: number;
  location_ar: string;
  location_en: string;
  description_ar: string;
  description_en: string;
  preparation_ar: string;
  preparation_en: string;
}

function toSummary(r: ServiceRow): ServiceSummary {
  const price = Number(r.price_minor);
  return {
    id: r.id,
    code: r.code,
    name: { ar: r.name_ar, en: r.name_en },
    category: r.category,
    modality: r.modality,
    durationMinutes: r.duration_minutes,
    priceMinor: price,
    taxMinor: taxOf(price, r.tax_rate_bp),
    currency: r.currency,
    cancellationHours: r.cancellation_hours,
    location: { ar: r.location_ar, en: r.location_en },
  };
}

const SERVICE_COLS = `s.id, s.code, s.name_ar, s.name_en, s.category, s.modality, s.duration_minutes, s.price_minor, s.tax_rate_bp, s.currency,
  s.cancellation_hours, s.location_ar, s.location_en, s.description_ar, s.description_en, s.preparation_ar, s.preparation_en`;

/** Approved providers with a verified, unexpired credential (the only bookable providers). */
const BOOKABLE_PROVIDER = `p.status = 'approved' AND EXISTS (SELECT 1 FROM app.provider_credentials c WHERE c.tenant_id = p.tenant_id
  AND c.provider_id = p.id AND c.status = 'verified' AND c.valid_from <= current_date AND (c.valid_until IS NULL OR c.valid_until >= current_date))`;

// Fully composed SQL. Interpolations are compile-time constant fragments only — never request data.
const SQL_LIST_SERVICES = `SELECT ${SERVICE_COLS} FROM app.services s
         WHERE s.status = 'active' AND s.modality = ANY($1::app.service_modality[])
           AND ($2::text IS NULL OR s.category = $2)
           AND ($3::text IS NULL OR s.name_ar ILIKE '%' || $3 || '%' OR s.name_en ILIKE '%' || $3 || '%')
           AND EXISTS (SELECT 1 FROM app.provider_services ps JOIN app.providers p ON p.tenant_id = ps.tenant_id AND p.id = ps.provider_id
                       WHERE ps.service_id = s.id AND ${BOOKABLE_PROVIDER})
         ORDER BY s.name_en, s.id LIMIT 100`;
const SQL_SERVICE_DETAIL = `SELECT ${SERVICE_COLS} FROM app.services s WHERE s.id = $1 AND s.status = 'active'`;
const SQL_SERVICE_PROVIDERS = `SELECT p.id, p.display_name_ar, p.display_name_en, p.specialty_ar, p.specialty_en,
              COALESCE((SELECT json_agg(json_build_object('type', c.credential_type, 'issuingAuthority', c.issuing_authority,
                        'validUntil', c.valid_until) ORDER BY c.valid_until)
                        FROM app.provider_credentials c WHERE c.tenant_id = p.tenant_id AND c.provider_id = p.id AND c.status = 'verified'), '[]') AS creds
       FROM app.provider_services ps JOIN app.providers p ON p.tenant_id = ps.tenant_id AND p.id = ps.provider_id
       WHERE ps.service_id = $1 AND ${BOOKABLE_PROVIDER} ORDER BY p.display_name_en`;

@Controller('api/v1')
@Surface('patient')
export class CatalogController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    @Inject(LIMITER) private readonly limiter: SharedLimiter,
  ) {}

  /** F03 discovery. Public within the tenant; disabled modalities are never exposed. */
  @Get('services')
  async list(@Req() req: Request, @Query() query: Record<string, unknown>): Promise<{ items: ServiceSummary[] }> {
    const tenant = requireTenant(req);
    const q = parse(listServicesQuerySchema, query);
    return this.db.withTenant({ tenantId: tenant.id, userId: req.actor?.userId }, async (tx) => {
      const rt = await tenantRuntime(tx, tenant.id, this.env);
      const modalities = enabledModalities(rt.features).filter((m) => !q.modality || m === q.modality);
      if (modalities.length === 0) return { items: [] };
      const r = await tx.query<ServiceRow>(
        SQL_LIST_SERVICES,
        [modalities, q.category ?? null, q.q?.replace(/[%_\\]/g, '') ?? null],
      );
      return { items: r.rows.map(toSummary) };
    });
  }

  @Get('services/:id')
  async detail(@Req() req: Request, @Param('id') id: string): Promise<ServiceDetail> {
    const tenant = requireTenant(req);
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    return this.db.withTenant({ tenantId: tenant.id, userId: req.actor?.userId }, async (tx) => {
      const rt = await tenantRuntime(tx, tenant.id, this.env);
      const r = await tx.query<ServiceRow>(SQL_SERVICE_DETAIL, [id]);
      const row = r.rows[0];
      if (!row || !enabledModalities(rt.features).includes(row.modality)) throw new ApiError('NOT_FOUND');
      const providers = await this.providersFor(tx, id);
      return {
        ...toSummary(row),
        description: { ar: row.description_ar, en: row.description_en },
        preparation: { ar: row.preparation_ar, en: row.preparation_en },
        providers,
      };
    });
  }

  private async providersFor(tx: Tx, serviceId: string) {
    const r = await tx.query<{ id: string; display_name_ar: string; display_name_en: string; specialty_ar: string; specialty_en: string; creds: unknown }>(
      SQL_SERVICE_PROVIDERS,
      [serviceId],
    );
    return r.rows.map((p) => ({
      id: p.id,
      displayName: { ar: p.display_name_ar, en: p.display_name_en },
      specialty: { ar: p.specialty_ar, en: p.specialty_en },
      credentials: p.creds as { type: string; issuingAuthority: string; validUntil: string | null }[],
    }));
  }

  /** Free slots computed in PostgreSQL in the tenant timezone; reveals only free/busy. */
  @Get('services/:id/availability')
  async availability(@Req() req: Request, @Param('id') id: string, @Query() query: Record<string, unknown>): Promise<{ items: Slot[] }> {
    const tenant = requireTenant(req);
    if (!(await this.limiter.allow('availability', tenant.id, { kind: 'ip', value: req.clientIp }))) throw new ApiError('RATE_LIMITED');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const q = parse(availabilityQuerySchema, query);
    return this.db.withTenant({ tenantId: tenant.id, userId: req.actor?.userId }, async (tx) => {
      const rt = await tenantRuntime(tx, tenant.id, this.env);
      const svc = await tx.query<{ modality: ServiceSummary['modality'] }>(`SELECT modality FROM app.services WHERE id = $1 AND status = 'active'`, [id]);
      if (!svc.rows[0] || !enabledModalities(rt.features).includes(svc.rows[0].modality)) throw new ApiError('NOT_FOUND');
      const r = await tx.query<{ provider_id: string; starts_at: Date; ends_at: Date; branch_id: string }>(
        `SELECT provider_id, starts_at, ends_at, branch_id FROM app.available_slots($1, $2::date, $3, $5) WHERE ($4::uuid IS NULL OR provider_id = $4)`,
        [id, q.from, q.days, q.providerId ?? null, q.branchId ?? null],
      );
      return {
        items: r.rows.map((s) => ({ providerId: s.provider_id, startsAt: s.starts_at.toISOString(), endsAt: s.ends_at.toISOString(), branchId: s.branch_id })),
      };
    });
  }

  /** D-22: this tenant's active branches (public catalog data). */
  @Get('branches')
  async branches(@Req() req: Request): Promise<{ items: Branch[] }> {
    const tenant = requireTenant(req);
    return this.db.withTenant({ tenantId: tenant.id, userId: req.actor?.userId }, async (tx) => {
      const r = await tx.query<BranchRow>(SQL_BRANCHES_ACTIVE);
      return { items: r.rows.map(toBranch) };
    });
  }
}
