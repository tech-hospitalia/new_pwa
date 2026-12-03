import { createHash, randomBytes } from 'node:crypto';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { domainClaimSchema, type Domain } from '@hl/contracts';
import type { Request } from 'express';
import { Database, type Tx } from '../../db/database.js';
import { ApiError, fromPg } from '../../http/errors.js';
import { normaliseHost } from '../../http/host.js';
import { Surface } from '../../http/surface.js';
import { parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';
import { DNS_TXT, type DnsTxt } from '../tenants/index.js';

interface Row {
  id: string;
  hostname: string;
  surface: Domain['surface'];
  status: Domain['status'];
  is_primary: boolean;
  verified_at: Date | null;
  tls_verified_at: Date | null;
}

const SQL_LIST = `SELECT id, hostname, surface, status, is_primary, verified_at, tls_verified_at FROM app.tenant_domains ORDER BY surface, hostname`;
const SQL_ONE = `SELECT id, hostname, surface, status, is_primary, verified_at, tls_verified_at FROM app.tenant_domains WHERE id = $1`;
const TXT_PREFIX = '_hl-verify.';

const toDomain = (r: Row): Domain => ({
  id: r.id,
  hostname: r.hostname,
  surface: r.surface,
  status: r.status,
  isPrimary: r.is_primary,
  verifiedAt: r.verified_at ? r.verified_at.toISOString() : null,
  tlsVerifiedAt: r.tls_verified_at ? r.tls_verified_at.toISOString() : null,
});

/** A public DNS name: at least two labels, no IP literal, no bare "localhost". */
function claimableHost(raw: string): string {
  const h = normaliseHost(raw);
  if (!h || h.length > 253 || !h.includes('.') || /^\d+(\.\d+){3}$/.test(h) || h === 'localhost') throw new ApiError('VALIDATION_FAILED');
  return h;
}

/**
 * F01 domain onboarding (CLAUDE.md §4): claim → publish TXT `_hl-verify.<host>` → verify → resolves. Pending and revoked
 * domains never resolve. A hostname taken anywhere gives the same CONFLICT, so tenants cannot be enumerated.
 */
@Controller('api/v1/admin/domains')
@Surface('admin')
export class DomainsController {
  constructor(@Inject(Database) private readonly db: Database, @Inject(DNS_TXT) private readonly dnsTxt: DnsTxt) {}

  @Get()
  async list(@Req() req: Request): Promise<{ items: Domain[] }> {
    return this.run(req, async (tx) => ({ items: (await tx.query<Row>(SQL_LIST)).rows.map(toDomain) }));
  }

  @Post()
  @HttpCode(201)
  async claim(@Req() req: Request, @Body() body: unknown) {
    const input = parse(domainClaimSchema, body);
    const hostname = claimableHost(input.hostname);
    const token = randomBytes(32).toString('base64url');
    const value = `hl-verify=${token}`;
    const hash = createHash('sha256').update(value, 'utf8').digest('hex');
    return this.run(req, async (tx, audit) => {
      const r = await tx.query<{ id: string }>(
        `INSERT INTO app.tenant_domains (tenant_id, hostname, surface, verification_token_hash) VALUES ($1, $2, $3, $4) RETURNING id`,
        [req.tenant!.id, hostname, input.surface, hash],
      );
      const id = r.rows[0]!.id;
      await audit('domain.claim', id, 'allowed');
      return { ...toDomain((await tx.query<Row>(SQL_ONE, [id])).rows[0]!), txt: { name: `${TXT_PREFIX}${hostname}`, value } };
    });
  }

  @Post(':id/verify')
  @HttpCode(200)
  async verify(@Req() req: Request, @Param('id') id: string) {
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    // Look the domain up first (tenant-scoped), then query DNS outside any transaction.
    const d = await this.run(req, async (tx) => (await tx.query<Row>(SQL_ONE, [id])).rows[0]);
    if (!d) throw new ApiError('NOT_FOUND');
    const records = d.status === 'pending' ? await this.dnsTxt(`${TXT_PREFIX}${d.hostname}`) : [];
    const values = records.map((chunks) => chunks.join('')).slice(0, 20);
    return this.run(req, async (tx, audit) => {
      const ok = (await tx.query<{ ok: boolean }>('SELECT app.verify_domain($1, $2) AS ok', [id, values])).rows[0]!.ok;
      await audit('domain.verify', id, ok ? 'allowed' : 'denied');
      return { status: ok ? 'verified' : 'pending', verified: ok };
    });
  }

  @Post(':id/revoke')
  @HttpCode(200)
  async revoke(@Req() req: Request, @Param('id') id: string): Promise<Domain> {
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    return this.run(req, async (tx, audit) => {
      await tx.query('SELECT app.revoke_domain($1)', [id]);
      await audit('domain.revoke', id, 'allowed');
      return toDomain((await tx.query<Row>(SQL_ONE, [id])).rows[0]!);
    });
  }

  private async run<T>(req: Request, fn: (tx: Tx, audit: (action: string, id: string, result: 'allowed' | 'denied') => Promise<void>) => Promise<T>): Promise<T> {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'domain');
    const tenantId = req.tenant!.id;
    try {
      return await this.db.withTenant({ tenantId, userId: actor.userId }, (tx) =>
        fn(tx, (action, resourceId, result) =>
          auditTx(tx, { tenantId, actorUserId: actor.userId, action, resourceType: 'domain', resourceId, result, correlationId: req.correlationId! }),
        ),
      );
    } catch (e) {
      if ((e as { code?: string } | null)?.code === 'HL422') throw new ApiError('INVALID_TRANSITION');
      throw fromPg(e) ?? e;
    }
  }
}
