import { Body, Controller, HttpCode, Inject, Patch, Post, Req } from '@nestjs/common';
import { createPatientRequestSchema, updatePatientRequestSchema } from '@hl/contracts';
import type { Request } from 'express';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';

@Controller('api/v1/patients')
@Surface('patient')
export class PatientsController {
  constructor(@Inject(Database) private readonly db: Database) {}

  /** F02 minimum profile. Creates the caller's own patient record in the current tenant only. */
  @Post('me')
  async createPatient(@Req() req: Request, @Body() body: unknown) {
    const actor = await requirePermission(req, this.db, 'profile.update_own', 'patient');
    const parsed = createPatientRequestSchema.safeParse(body);
    if (!parsed.success) throw new ApiError('VALIDATION_FAILED');
    const tenant = req.tenant!;
    return this.db.withTenant({ tenantId: tenant.id, userId: actor.userId }, async (tx) => {
      const r = await tx.query<{ id: string }>(
        `INSERT INTO app.patients (tenant_id, user_id, given_name, family_name, preferred_locale)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (tenant_id, user_id) DO NOTHING RETURNING id`,
        [tenant.id, actor.userId, parsed.data.givenName, parsed.data.familyName, parsed.data.preferredLocale],
      );
      if (!r.rows[0]) throw new ApiError('CONFLICT');
      await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: 'patient.create', resourceType: 'patient', resourceId: r.rows[0].id, result: 'allowed', correlationId: req.correlationId! });
      return { id: r.rows[0].id };
    });
  }

  /** Legacy parity LEG-PROF-002 (redesigned): the caller edits only their own minimum profile; identity from the session. */
  @Patch('me')
  @HttpCode(200)
  async updatePatient(@Req() req: Request, @Body() body: unknown) {
    const actor = await requirePermission(req, this.db, 'profile.update_own', 'patient');
    const parsed = updatePatientRequestSchema.safeParse(body);
    if (!parsed.success) throw new ApiError('VALIDATION_FAILED');
    const tenant = req.tenant!;
    const input = parsed.data;
    return this.db.withTenant({ tenantId: tenant.id, userId: actor.userId }, async (tx) => {
      const cur = await tx.query<{ id: string; version: number }>('SELECT id, version FROM app.patients WHERE user_id = $1 FOR UPDATE', [actor.userId]);
      const row = cur.rows[0];
      if (!row) throw new ApiError('NOT_FOUND');
      if (row.version !== input.version) throw new ApiError('STALE_VERSION');
      await tx.query(
        `UPDATE app.patients SET given_name = $2, family_name = $3, preferred_locale = $4, version = version + 1, updated_at = now() WHERE id = $1`,
        [row.id, input.givenName, input.familyName, input.preferredLocale],
      );
      await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: 'patient.update', resourceType: 'patient', resourceId: row.id, result: 'allowed', correlationId: req.correlationId! });
      return { givenName: input.givenName, familyName: input.familyName, preferredLocale: input.preferredLocale, version: input.version + 1 };
    });
  }
}
