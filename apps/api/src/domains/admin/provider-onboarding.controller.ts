import { Body, Controller, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { credentialCreateSchema, providerCreateSchema, providerLinkSchema } from '@hl/contracts';
import type { Request } from 'express';
import { Database, type Tx } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { guarded, parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';

const SQL_PROVIDER = `SELECT p.id, p.display_name_ar, p.display_name_en, p.specialty_ar, p.specialty_en, p.status, p.user_id IS NOT NULL AS has_login
  FROM app.providers p WHERE p.id = $1`;
interface ProviderRow {
  id: string;
  display_name_ar: string;
  display_name_en: string;
  specialty_ar: string;
  specialty_en: string;
  status: string;
  has_login: boolean;
}
const toProvider = (p: ProviderRow) => ({
  id: p.id,
  displayName: { ar: p.display_name_ar, en: p.display_name_en },
  specialty: { ar: p.specialty_ar, en: p.specialty_en },
  status: p.status,
  hasLogin: p.has_login,
});

/** The user must hold an active provider role in THIS tenant (RLS-scoped read: other tenants' users look absent). */
async function requireProviderMember(tx: Tx, userId: string): Promise<void> {
  const m = await tx.query(`SELECT 1 FROM app.memberships WHERE user_id = $1 AND role = 'provider' AND status = 'active'`, [userId]);
  if (!m.rowCount) throw new ApiError('INVALID_TRANSITION');
}

/**
 * Provider onboarding on the admin host (R-19). Profiles start `pending`; approval happens only through credential
 * verification (existing endpoint, separation of duties), never by setting a status here.
 */
@Controller('api/v1/admin/providers')
@Surface('admin')
export class ProviderOnboardingController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Post()
  @HttpCode(201)
  async create(@Req() req: Request, @Body() body: unknown) {
    const input = parse(providerCreateSchema, body);
    return this.run(req, async (tx, audit) => {
      const existing = await tx.query('SELECT 1 FROM app.providers WHERE user_id = $1', [input.userId]);
      if (existing.rowCount) throw new ApiError('CONFLICT');
      await requireProviderMember(tx, input.userId);
      const r = await tx.query<{ id: string }>(
        `INSERT INTO app.providers (tenant_id, user_id, display_name_ar, display_name_en, specialty_ar, specialty_en, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'pending') RETURNING id`,
        [req.tenant!.id, input.userId, input.displayName.ar, input.displayName.en, input.specialty.ar, input.specialty.en],
      );
      const id = r.rows[0]!.id;
      await audit('provider.create', id);
      return toProvider((await tx.query<ProviderRow>(SQL_PROVIDER, [id])).rows[0]!);
    });
  }

  /** Gives an existing clinician profile without a login to a provider member (one login per profile, never reassigned). */
  @Post(':id/link')
  @HttpCode(200)
  async link(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(providerLinkSchema, body);
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    return this.run(req, async (tx, audit) => {
      const p = await tx.query<{ user_id: string | null }>('SELECT user_id FROM app.providers WHERE id = $1 FOR UPDATE', [id]);
      if (!p.rows[0]) throw new ApiError('NOT_FOUND');
      if (p.rows[0].user_id) throw new ApiError('INVALID_TRANSITION');
      const taken = await tx.query('SELECT 1 FROM app.providers WHERE user_id = $1', [input.userId]);
      if (taken.rowCount) throw new ApiError('CONFLICT');
      await requireProviderMember(tx, input.userId);
      await tx.query('UPDATE app.providers SET user_id = $2 WHERE id = $1 AND user_id IS NULL', [id, input.userId]);
      await audit('provider.link', id);
      return toProvider((await tx.query<ProviderRow>(SQL_PROVIDER, [id])).rows[0]!);
    });
  }

  @Post(':id/credentials')
  @HttpCode(201)
  async addCredential(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(credentialCreateSchema, body);
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    return this.run(req, async (tx, audit) => {
      const p = await tx.query('SELECT 1 FROM app.providers WHERE id = $1', [id]);
      if (!p.rowCount) throw new ApiError('NOT_FOUND');
      const r = await tx.query<{ id: string }>(
        `INSERT INTO app.provider_credentials (tenant_id, provider_id, credential_type, issuing_authority, reference, valid_from, valid_until)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [req.tenant!.id, id, input.type, input.issuingAuthority, input.reference, input.validFrom, input.validUntil],
      );
      const cid = r.rows[0]!.id;
      await audit('provider_credential.create', cid);
      return { id: cid, providerId: id, type: input.type, reference: input.reference, issuingAuthority: input.issuingAuthority, validFrom: input.validFrom, validUntil: input.validUntil, status: 'pending' };
    });
  }

  private async run<T>(req: Request, fn: (tx: Tx, audit: (action: string, id: string) => Promise<void>) => Promise<T>): Promise<T> {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'provider');
    const tenantId = req.tenant!.id;
    return guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, (tx) =>
        fn(tx, (action, resourceId) =>
          auditTx(tx, { tenantId, actorUserId: actor.userId, action, resourceType: action.startsWith('provider_credential') ? 'provider_credential' : 'provider', resourceId, result: 'allowed', correlationId: req.correlationId! }),
        ),
      ),
    );
  }
}
