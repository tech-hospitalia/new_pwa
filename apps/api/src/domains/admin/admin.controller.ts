import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { adminAvailabilitySchema, adminRoleRequestSchema, adminServicePatchSchema, adminServiceUpsertSchema } from '@hl/contracts';
import type { Request } from 'express';
import { z } from 'zod';
import { ENV, type Env } from '../../config/env.js';
import { Database, type Tx } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { decodeCursor, decodeKeyCursor, encodeCursor, encodeKeyCursor } from '../../shared/cursor.js';
import { guarded, parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';
import { tenantRuntime } from '../tenants/index.js';

/** app.member_role (migration 0001), the allowlist for the members list role filter. */
const MEMBER_ROLES = ['patient', 'provider', 'scheduler', 'billing', 'tenant_admin', 'clinical_supervisor', 'auditor'] as const;

/** Same content hash as the providers listing (availability_version). */
const SQL_AVAILABILITY_VERSION = `SELECT left(encode(sha256(convert_to(coalesce(string_agg(concat_ws(':', a.weekday, a.start_minute, a.end_minute, a.valid_from, a.valid_until, a.branch_id),
  ',' ORDER BY a.weekday, a.start_minute, a.end_minute, a.valid_from), ''), 'UTF8')), 'hex'), 32) AS v
  FROM app.availability_rules a WHERE a.provider_id = $1`;

/** F08 tenant operations. Admin surface only; tenant_admin permission; every write audited. */
@Controller('api/v1/admin')
@Surface('admin')
export class AdminController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(ENV) private readonly env: Env) {}

  private async admin(req: Request, resource: string) {
    const actor = await requirePermission(req, this.db, 'tenant.configure', resource);
    return { actor, tenantId: req.tenant!.id };
  }

  @Get('tenant')
  async tenant(@Req() req: Request) {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'tenant');
    const tenant = req.tenant!;
    return this.db.withTenant({ tenantId: tenant.id, userId: actor.userId }, async (tx) => {
      const d = await tx.query<{ hostname: string; status: string; is_primary: boolean }>(
        'SELECT hostname, status, is_primary FROM app.tenant_domains ORDER BY hostname',
      );
      const v = await tx.query<{ version: number; status: string }>('SELECT version, status FROM app.tenant_config_versions ORDER BY version');
      const m = await tx.query<{ role: string; n: string }>('SELECT role, count(*)::text AS n FROM app.memberships GROUP BY role ORDER BY role');
      return {
        slug: tenant.slug,
        domains: d.rows.map((r) => ({ hostname: r.hostname, status: r.status, isPrimary: r.is_primary })),
        configVersions: v.rows,
        membershipCounts: Object.fromEntries(m.rows.map((r) => [r.role, Number(r.n)])),
      };
    });
  }

  @Get('metrics')
  async metrics(@Req() req: Request) {
    const { actor, tenantId } = await this.admin(req, 'metrics');
    return this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ status: string; n: string }>(
        `SELECT status::text, count(*)::text AS n FROM app.bookings WHERE starts_at >= now() - interval '30 days' GROUP BY status`,
      );
      const s = await tx.query<{ services: string; providers: string; patients: string }>(
        `SELECT (SELECT count(*) FROM app.services WHERE status = 'active')::text AS services,
                (SELECT count(*) FROM app.providers WHERE status = 'approved')::text AS providers,
                (SELECT count(*) FROM app.patients)::text AS patients`,
      );
      const row = s.rows[0]!;
      return {
        bookingsLast30DaysByStatus: Object.fromEntries(r.rows.map((x) => [x.status, Number(x.n)])),
        activeServices: Number(row.services),
        approvedProviders: Number(row.providers),
        patients: Number(row.patients),
      };
    });
  }

  @Get('services')
  async services(@Req() req: Request) {
    const { actor, tenantId } = await this.admin(req, 'service');
    return this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ id: string; code: string; name_ar: string; name_en: string; modality: string; status: string; price_minor: string;
        currency: string; duration_minutes: number; version: number; provider_ids: string[] }>(
        `SELECT s.id, s.code, s.name_ar, s.name_en, s.modality, s.status, s.price_minor, s.currency, s.duration_minutes, s.version,
                COALESCE(array_agg(ps.provider_id) FILTER (WHERE ps.provider_id IS NOT NULL), '{}') AS provider_ids
         FROM app.services s LEFT JOIN app.provider_services ps ON ps.tenant_id = s.tenant_id AND ps.service_id = s.id
         GROUP BY s.id ORDER BY s.name_en`,
      );
      return {
        items: r.rows.map((s) => ({
          id: s.id, code: s.code, name: { ar: s.name_ar, en: s.name_en }, modality: s.modality, status: s.status,
          priceMinor: Number(s.price_minor), currency: s.currency, durationMinutes: s.duration_minutes, version: s.version, providerIds: s.provider_ids,
        })),
      };
    });
  }

  @Post('services')
  async createService(@Req() req: Request, @Body() body: unknown) {
    const { actor, tenantId } = await this.admin(req, 'service');
    const input = parse(adminServiceUpsertSchema, body);
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const rt = await tenantRuntime(tx, tenantId, this.env);
        const r = await tx.query<{ id: string }>(
          `INSERT INTO app.services (tenant_id, code, name_ar, name_en, description_ar, description_en, preparation_ar, preparation_en,
             location_ar, location_en, category, modality, duration_minutes, price_minor, tax_rate_bp, currency, cancellation_hours)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
          [tenantId, input.code, input.name.ar, input.name.en, input.description.ar, input.description.en, input.preparation.ar, input.preparation.en,
           input.location.ar, input.location.en, input.category, input.modality, input.durationMinutes, input.priceMinor, input.taxRateBp,
           rt.currency, input.cancellationHours],
        );
        const id = r.rows[0]!.id;
        await this.linkProviders(tx, tenantId, id, input.providerIds);
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'service.create', resourceType: 'service', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        return { id };
      }),
    );
  }

  @Patch('services/:id')
  async patchService(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { actor, tenantId } = await this.admin(req, 'service');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const input = parse(adminServicePatchSchema, body);
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const r = await tx.query<{ version: number }>(
          `UPDATE app.services SET status = COALESCE($3::app.record_status, status), price_minor = COALESCE($4, price_minor),
             version = version + 1, updated_at = now()
           WHERE id = $1 AND version = $2 RETURNING version`,
          [id, input.version, input.status ?? null, input.priceMinor ?? null],
        );
        if (!r.rows[0]) {
          const exists = await tx.query('SELECT 1 FROM app.services WHERE id = $1', [id]);
          throw new ApiError(exists.rowCount ? 'STALE_VERSION' : 'NOT_FOUND');
        }
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'service.update', resourceType: 'service', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        return { id, version: r.rows[0].version };
      }),
    );
  }

  private async linkProviders(tx: Tx, tenantId: string, serviceId: string, providerIds: string[]) {
    for (const pid of providerIds) {
      // Composite FK (tenant_id, provider_id) rejects providers from other tenants.
      await tx.query(`INSERT INTO app.provider_services (tenant_id, provider_id, service_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [tenantId, pid, serviceId]);
    }
  }

  @Get('providers')
  async providers(@Req() req: Request) {
    const { actor, tenantId } = await this.admin(req, 'provider');
    return this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ id: string; display_name_ar: string; display_name_en: string; status: string; has_login: boolean; user_id: string | null; credentials: unknown; availability: unknown; availability_version: string }>(
        `SELECT p.id, p.display_name_ar, p.display_name_en, p.status, p.user_id IS NOT NULL AS has_login, p.user_id,
                COALESCE((SELECT json_agg(json_build_object('id', c.id, 'type', c.credential_type, 'issuingAuthority', c.issuing_authority,
                  'reference', c.reference, 'validUntil', c.valid_until, 'status', c.status) ORDER BY c.created_at)
                  FROM app.provider_credentials c WHERE c.tenant_id = p.tenant_id AND c.provider_id = p.id), '[]') AS credentials,
                COALESCE((SELECT json_agg(json_build_object('weekday', a.weekday, 'startMinute', a.start_minute, 'endMinute', a.end_minute,
                  'validFrom', a.valid_from, 'validUntil', a.valid_until, 'branchId', a.branch_id) ORDER BY a.weekday, a.start_minute)
                  FROM app.availability_rules a WHERE a.tenant_id = p.tenant_id AND a.provider_id = p.id
                    AND (a.valid_until IS NULL OR a.valid_until >= current_date)), '[]') AS availability,
                (SELECT left(encode(sha256(convert_to(coalesce(string_agg(concat_ws(':', a.weekday, a.start_minute, a.end_minute, a.valid_from, a.valid_until, a.branch_id),
                  ',' ORDER BY a.weekday, a.start_minute, a.end_minute, a.valid_from), ''), 'UTF8')), 'hex'), 32)
                  FROM app.availability_rules a WHERE a.tenant_id = p.tenant_id AND a.provider_id = p.id) AS availability_version
         FROM app.providers p ORDER BY p.display_name_en`,
      );
      return {
        items: r.rows.map((p) => ({ id: p.id, displayName: { ar: p.display_name_ar, en: p.display_name_en }, status: p.status, hasLogin: p.has_login, userId: p.user_id, credentials: p.credentials, availability: p.availability, availabilityVersion: p.availability_version })),
      };
    });
  }

  /** Credential verification is a human decision recorded with verifier identity; approval requires a verified credential. */
  @Post('providers/:id/credentials/:credentialId/verify')
  @HttpCode(200)
  async verifyCredential(@Req() req: Request, @Param('id') id: string, @Param('credentialId') credentialId: string, @Body() body: unknown) {
    const { actor, tenantId } = await this.admin(req, 'provider_credential');
    if (!uuid.safeParse(id).success || !uuid.safeParse(credentialId).success) throw new ApiError('NOT_FOUND');
    const input = parse(z.object({ decision: z.enum(['verified', 'rejected']) }).strict(), body);
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        // Separation of duties: nobody verifies their own clinical credential (security review LOW).
        const self = await tx.query('SELECT 1 FROM app.providers WHERE id = $1 AND user_id = $2', [id, actor.userId]);
        if (self.rowCount) throw new ApiError('FORBIDDEN');
        const r = await tx.query(
          `UPDATE app.provider_credentials SET status = $3::app.credential_status,
             verified_by = CASE WHEN $3::text = 'verified' THEN $4::uuid END, verified_at = CASE WHEN $3::text = 'verified' THEN now() END
           WHERE id = $2 AND provider_id = $1`,
          [id, credentialId, input.decision, actor.userId],
        );
        if (r.rowCount !== 1) throw new ApiError('NOT_FOUND');
        const ok = await tx.query(
          `SELECT 1 FROM app.provider_credentials WHERE provider_id = $1 AND status = 'verified'
             AND valid_from <= current_date AND (valid_until IS NULL OR valid_until >= current_date)`,
          [id],
        );
        await tx.query(`UPDATE app.providers SET status = $2::app.provider_status WHERE id = $1 AND status <> 'suspended'`, [id, ok.rowCount ? 'approved' : 'pending']);
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: `provider_credential.${input.decision}`, resourceType: 'provider_credential', resourceId: credentialId, result: 'allowed', correlationId: req.correlationId! });
        return { providerId: id, credentialId, decision: input.decision, providerStatus: ok.rowCount ? 'approved' : 'pending' };
      }),
    );
  }

  @Put('providers/:id/availability')
  async setAvailability(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const { actor, tenantId } = await this.admin(req, 'availability');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const input = parse(adminAvailabilitySchema, body);
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        // Lock the clinician, then compare the content hash the admin saw: a concurrent edit → STALE_VERSION, never a lost update.
        const p = await tx.query('SELECT 1 FROM app.providers WHERE id = $1 FOR UPDATE', [id]);
        if (!p.rowCount) throw new ApiError('NOT_FOUND');
        const cur = await tx.query<{ v: string }>(SQL_AVAILABILITY_VERSION, [id]);
        if (cur.rows[0]!.v !== input.expectedVersion) throw new ApiError('STALE_VERSION');
        // D-22: each period names an active branch of this tenant (RLS hides other tenants' branches → NOT_FOUND); default otherwise.
        const branchIds = [...new Set(input.rules.flatMap((r) => (r.branchId ? [r.branchId] : [])))];
        if (branchIds.length) {
          const ok = await tx.query(`SELECT id FROM app.branches WHERE id = ANY($1::uuid[]) AND status = 'active'`, [branchIds]);
          if (ok.rowCount !== branchIds.length) throw new ApiError('NOT_FOUND');
        }
        await tx.query('DELETE FROM app.availability_rules WHERE provider_id = $1', [id]);
        for (const r of input.rules) {
          await tx.query(
            `INSERT INTO app.availability_rules (tenant_id, provider_id, weekday, start_minute, end_minute, branch_id) VALUES ($1,$2,$3,$4,$5,$6)`,
            [tenantId, id, r.weekday, r.startMinute, r.endMinute, r.branchId ?? null],
          );
        }
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'availability.replace', resourceType: 'provider', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        return { providerId: id, rules: input.rules.length };
      }),
    );
  }

  @Get('bookings')
  async bookings(@Req() req: Request, @Query('cursor') cursor?: string, @Query('status') status?: string) {
    const { actor, tenantId } = await this.admin(req, 'booking');
    const st = status === undefined ? null : parse(z.enum(['slot_held', 'confirmed', 'checked_in', 'cancelled', 'no_show', 'expired', 'completed']), status);
    const c = decodeCursor(cursor);
    return this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ id: string; status: string; starts_at: Date; name_en: string; name_ar: string; provider_en: string; provider_ar: string;
        given_name: string; family_name: string }>(
        `SELECT b.id, b.status, b.starts_at, s.name_en, s.name_ar, p.display_name_en AS provider_en, p.display_name_ar AS provider_ar,
                pt.given_name, pt.family_name
         FROM app.bookings b
         JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id
         JOIN app.providers p ON p.tenant_id = b.tenant_id AND p.id = b.provider_id
         JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id
         WHERE ($1::app.booking_status IS NULL OR b.status = $1)
           AND ($2::timestamptz IS NULL OR (b.starts_at, b.id) < ($2::timestamptz, $3::uuid))
         ORDER BY b.starts_at DESC, b.id DESC LIMIT 51`,
        [st, c?.t ?? null, c?.id ?? null],
      );
      const rows = r.rows.slice(0, 50);
      const last = rows[rows.length - 1];
      return {
        items: rows.map((b) => ({
          id: b.id, status: b.status, startsAt: b.starts_at.toISOString(), service: { ar: b.name_ar, en: b.name_en },
          provider: { ar: b.provider_ar, en: b.provider_en }, patient: { givenName: b.given_name, familyName: b.family_name },
        })),
        nextCursor: r.rows.length > 50 && last ? encodeCursor(last.starts_at, last.id) : null,
      };
    });
  }

  /**
   * D-7 (ADR-0017 §6): tenant members, 50 per page in the established order (family name NULLS LAST, then user id), audited per read
   * with the count only. `role` (allowlisted) narrows to members holding that role; without it every member is listed, as before.
   */
  @Get('members')
  async members(@Req() req: Request, @Query('cursor') cursor?: string, @Query('role') role?: string) {
    const { actor, tenantId } = await this.admin(req, 'membership');
    const only = role === undefined ? null : parse(z.enum(MEMBER_ROLES), role);
    const c = decodeKeyCursor(cursor);
    return this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ user_id: string; roles: string[]; given_name: string | null; family_name: string | null }>(
        `SELECT m.user_id, array_agg(m.role::text ORDER BY m.role) FILTER (WHERE m.status = 'active') AS roles, pt.given_name, pt.family_name
         FROM app.memberships m LEFT JOIN app.patients pt ON pt.tenant_id = m.tenant_id AND pt.user_id = m.user_id
         WHERE ($1::app.member_role IS NULL OR m.user_id IN (SELECT r.user_id FROM app.memberships r WHERE r.role = $1 AND r.status = 'active'))
           AND (NOT $2::boolean
                OR ($3::text IS NULL AND pt.family_name IS NULL AND m.user_id > $4::uuid)
                OR ($3::text IS NOT NULL AND (pt.family_name > $3 OR (pt.family_name = $3 AND m.user_id > $4::uuid) OR pt.family_name IS NULL)))
         GROUP BY m.user_id, pt.given_name, pt.family_name ORDER BY pt.family_name NULLS LAST, m.user_id LIMIT 51`,
        [only, c !== null, c?.k ?? null, c?.id ?? null],
      );
      const rows = r.rows.slice(0, 50);
      const last = rows.at(-1);
      await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'member.list', resourceType: 'membership', resourceId: `results:${rows.length}`, purpose: 'manage_roles', result: 'allowed', correlationId: req.correlationId! });
      return {
        items: rows.map((m) => ({ userId: m.user_id, roles: m.roles ?? [], name: m.given_name ? `${m.given_name} ${m.family_name}` : null })),
        nextCursor: r.rows.length > 50 && last ? encodeKeyCursor(last.family_name, last.user_id) : null,
      };
    });
  }

  /** Delegates to app.admin_set_role (definer): admin-only, existing members only, no self-change, audited in-database. */
  @Post('members/:userId/roles')
  @HttpCode(200)
  async setRole(@Req() req: Request, @Param('userId') userId: string, @Body() body: unknown) {
    const { actor, tenantId } = await this.admin(req, 'membership');
    if (!uuid.safeParse(userId).success) throw new ApiError('NOT_FOUND');
    const input = parse(adminRoleRequestSchema, body);
    await guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, (tx) =>
        tx.query('SELECT app.admin_set_role($1, $2::app.member_role, $3, $4)', [userId, input.role, input.active, req.correlationId]),
      ),
    );
    return { userId, role: input.role, active: input.active };
  }
}
