import { readFileSync } from 'node:fs';
import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { releaseAcceptSchema, releaseManifestSchema, type ReleaseManifest, type ReleaseView } from '@hl/contracts';
import type { Request } from 'express';
import { ENV, type Env } from '../../config/env.js';
import { Database, type Tx } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { guarded, parse } from '../../shared/validation.js';
import { auditDenial, auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';

/** Version of the acceptance statement the screen shows; bump it whenever its wording changes. */
export const RELEASE_STATEMENT_VERSION = 'v1';
/** D-24 step-up: accepting needs a sign-in (a fresh IdP login) within this window. */
export const STEP_UP_WINDOW_MS = 10 * 60_000;

/** The release under review, from the pipeline's configuration. A manifest that is set but invalid stops start-up (fail closed). */
export function loadRelease(env: Env): ({ id: string } & ReleaseManifest) | null {
  if (!env.RELEASE_ID) return null;
  const manifest: ReleaseManifest = env.RELEASE_MANIFEST
    ? parse(releaseManifestSchema, JSON.parse(readFileSync(env.RELEASE_MANIFEST, 'utf8')))
    : { summary: { ar: env.RELEASE_ID, en: env.RELEASE_ID }, blockers: [] };
  return { id: env.RELEASE_ID, ...manifest };
}

interface LicenceRow {
  id: string;
  reference: string;
  status: string;
  valid_until: Date | null;
  issuing_authority: string;
  in_date: boolean;
}
/** The signed-in person's own licence on their clinician profile in this tenant: a valid one first, else the most recent. */
const SQL_OWN_LICENCE = `SELECT c.id, c.reference, c.status, c.valid_until, c.issuing_authority,
    (c.status = 'verified' AND c.valid_from <= current_date AND (c.valid_until IS NULL OR c.valid_until >= current_date)) AS in_date
  FROM app.provider_credentials c JOIN app.providers p ON p.tenant_id = c.tenant_id AND p.id = c.provider_id
  WHERE c.tenant_id = app.current_tenant_id() AND p.user_id = app.current_user_id() AND c.credential_type = 'medical_license'
    AND p.status = 'approved'
  ORDER BY in_date DESC, c.valid_until DESC NULLS FIRST, c.created_at DESC LIMIT 1`;
const SQL_ACCEPTANCE = `SELECT release_id, statement_version, accepted_at FROM app.release_acceptances WHERE tenant_id = app.current_tenant_id() AND release_id = $1`;
const SQL_INSERT = `INSERT INTO app.release_acceptances (tenant_id, release_id, accepted_by, credential_id, licence_reference, statement_version)
  VALUES (app.current_tenant_id(), $1, app.current_user_id(), $2, $3, $4) RETURNING release_id, statement_version, accepted_at`;

const ownLicence = async (tx: Tx) => (await tx.query<LicenceRow>(SQL_OWN_LICENCE)).rows[0] ?? null;
const recentlySignedIn = (at: Date) => Date.now() - at.getTime() <= STEP_UP_WINDOW_MS;

/**
 * D-24 clinical-owner release acceptance ("Licence and release" screen). Admin surface. Tenant admins see it read-only;
 * only a clinical supervisor with a verified, in-date licence, signed in within the last 10 minutes, can accept.
 * Accepting records the release for the pipeline's gate; it never deploys anything.
 */
@Controller('api/v1/admin/release')
@Surface('admin')
export class ReleaseController {
  private readonly release: ReturnType<typeof loadRelease>;

  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(ENV) env: Env,
  ) {
    this.release = loadRelease(env);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  async view(@Req() req: Request): Promise<ReleaseView> {
    const actor = await requirePermission(req, this.db, 'release.view', 'release');
    const supervisor = actor.roles.includes('clinical_supervisor');
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => {
      const acc = this.release ? (await tx.query(SQL_ACCEPTANCE, [this.release.id])).rows[0] : undefined;
      const lic = supervisor ? await ownLicence(tx) : null;
      const blockedBy: ReleaseView['blockedBy'] = !this.release
        ? 'NO_RELEASE'
        : !supervisor
          ? 'ROLE'
          : acc
            ? 'ALREADY_ACCEPTED'
            : !lic?.in_date
              ? 'LICENCE'
              : !recentlySignedIn(actor.authenticatedAt)
                ? 'STEP_UP'
                : undefined;
      return {
        release: this.release,
        acceptance: acc ? { releaseId: acc.release_id, statementVersion: acc.statement_version, acceptedAt: acc.accepted_at.toISOString() } : null,
        licence: lic ? { status: lic.status, validUntil: lic.valid_until ? lic.valid_until.toISOString().slice(0, 10) : null, issuingAuthority: lic.issuing_authority } : null,
        statementVersion: RELEASE_STATEMENT_VERSION,
        canAccept: blockedBy === undefined,
        ...(blockedBy ? { blockedBy } : {}),
      };
    });
  }

  @Post('accept')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async accept(@Req() req: Request, @Body() body: unknown) {
    const actor = await requirePermission(req, this.db, 'release.accept', 'release');
    const { releaseId, statementVersion } = parse(releaseAcceptSchema, body);
    const tenantId = req.tenant!.id;
    const deny = async (code: 'RELEASE_MISMATCH' | 'STEP_UP_REQUIRED' | 'LICENCE_NOT_VALID') => {
      await auditDenial(this.db, { tenantId, actorUserId: actor.userId, action: 'release.accept', resourceType: 'release', resourceId: releaseId, purpose: code.toLowerCase(), result: 'denied', correlationId: req.correlationId! });
      return new ApiError(code);
    };
    // The screen must have shown the release and statement under review now; anything else is a stale or forged request.
    if (!this.release || releaseId !== this.release.id || statementVersion !== RELEASE_STATEMENT_VERSION) throw await deny('RELEASE_MISMATCH');
    if (!recentlySignedIn(actor.authenticatedAt)) throw await deny('STEP_UP_REQUIRED');
    const out = await guarded(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const lic = await ownLicence(tx);
        if (!lic?.in_date) return null;
        const r = await tx.query(SQL_INSERT, [releaseId, lic.id, lic.reference, statementVersion]);
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'release.accept', resourceType: 'release', resourceId: releaseId, purpose: 'clinical_release_signoff', result: 'allowed', correlationId: req.correlationId! });
        const row = r.rows[0]!;
        return { releaseId: row.release_id as string, statementVersion: row.statement_version as string, acceptedAt: (row.accepted_at as Date).toISOString() };
      }),
    );
    if (!out) throw await deny('LICENCE_NOT_VALID');
    return out;
  }
}
