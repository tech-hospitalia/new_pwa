import { Body, Controller, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { patientSearchQuerySchema, type PatientSearchResult } from '@hl/contracts';
import type { Request } from 'express';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { LIMITER } from '../../config/env.js';
import type { SharedLimiter } from '../../http/rate-limit.js';
import { Surface } from '../../http/surface.js';
import { parse } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';

const MAX_RESULTS = 20;

/**
 * Who sees whom is decided by row-level security on app.patients (staff_read): tenant admins see every patient of the tenant;
 * clinicians only patients they have a booking with. The clinician query also states the care relationship explicitly.
 */
const SQL_SEARCH_TENANT = `SELECT p.id, p.given_name, p.family_name FROM app.patients p
  WHERE (p.given_name || ' ' || p.family_name) ILIKE $1 ESCAPE '\\'
  ORDER BY p.family_name, p.given_name, p.id LIMIT ${MAX_RESULTS}`;
const SQL_SEARCH_ASSIGNED = `SELECT p.id, p.given_name, p.family_name FROM app.patients p
  WHERE (p.given_name || ' ' || p.family_name) ILIKE $1 ESCAPE '\\'
    AND EXISTS (SELECT 1 FROM app.bookings b WHERE b.tenant_id = p.tenant_id AND b.patient_id = p.id AND b.provider_id = app.current_provider_id())
  ORDER BY p.family_name, p.given_name, p.id LIMIT ${MAX_RESULTS}`;

/** Contains-match pattern with LIKE wildcards in the user's text escaped. */
const pattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function search(db: Database, limiter: SharedLimiter, req: Request, sql: string, body: unknown): Promise<{ items: PatientSearchResult[] }> {
  const actor = await requirePermission(req, db, 'patient.search', 'patient');
  const tenantId = req.tenant!.id;
  if (!(await limiter.allow('search', tenantId, { kind: 'user', value: actor.userId }))) throw new ApiError('RATE_LIMITED');
  const { q } = parse(patientSearchQuerySchema, body);
  return db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
    const r = await tx.query<{ id: string; given_name: string; family_name: string }>(sql, [pattern(q)]);
    // Audited without the query text (it is personal data); only that a search happened and how many names it returned.
    await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'patient.search', resourceType: 'patient', resourceId: `results:${r.rowCount ?? 0}`, purpose: 'find_patient', result: 'allowed', correlationId: req.correlationId! });
    return { items: r.rows.map((p) => ({ id: p.id, givenName: p.given_name, familyName: p.family_name })) };
  });
}

/**
 * D-23: tenant admins find patients by name (names only, no clinical data).
 * POST with the name in the body (D-35): a name never appears in a URL, browser history or access log.
 */
@Controller('api/v1/admin/patients')
@Surface('admin')
export class AdminPatientSearchController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(LIMITER) private readonly limiter: SharedLimiter,
  ) {}

  @Post('search')
  @HttpCode(200)
  find(@Req() req: Request, @Body() body: unknown) {
    return search(this.db, this.limiter, req, SQL_SEARCH_TENANT, body);
  }
}

/** D-23: clinicians find patients within their care relationships only. */
@Controller('api/v1/provider/patients')
@Surface('provider')
export class ProviderPatientSearchController {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(LIMITER) private readonly limiter: SharedLimiter,
  ) {}

  @Post('search')
  @HttpCode(200)
  find(@Req() req: Request, @Body() body: unknown) {
    return search(this.db, this.limiter, req, SQL_SEARCH_ASSIGNED, body);
  }
}
