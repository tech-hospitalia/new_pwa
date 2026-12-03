import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import {
  configDraftCreateSchema,
  configDraftUpdateSchema,
  configPublishSchema,
  type AdminConfigView,
  type ConfigVersion,
} from '@hl/contracts';
import { contrastIssues, privateConfigSchema, publicBrandingSchema } from '@hl/tenant-config';
import type { Request } from 'express';
import { Database, type Tx } from '../../db/database.js';
import { ApiError, fromPg } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';

interface Row {
  id: string;
  version: number;
  status: 'draft' | 'published' | 'archived';
  revision: number;
  created_at: Date;
  published_at: Date | null;
  public_branding: unknown;
  private_config: unknown;
}

const SQL_ALL = `SELECT id, version, status, revision, created_at, published_at, public_branding, private_config
  FROM app.tenant_config_versions ORDER BY version DESC LIMIT 50`;
const SQL_ONE = `SELECT id, version, status, revision, created_at, published_at, public_branding, private_config
  FROM app.tenant_config_versions WHERE id = $1`;
const SQL_PUBLISHED = `SELECT id, version, status, revision, created_at, published_at, public_branding, private_config
  FROM app.tenant_config_versions WHERE status = 'published'`;

/** Admin view of a version: branding, requested features and contrast report. Secret references never leave the server. */
function view(r: Row): ConfigVersion {
  const branding = publicBrandingSchema.parse(r.public_branding);
  return {
    id: r.id,
    version: r.version,
    status: r.status,
    revision: r.revision,
    createdAt: r.created_at.toISOString(),
    publishedAt: r.published_at ? r.published_at.toISOString() : null,
    branding,
    features: privateConfigSchema.parse(r.private_config).features,
    contrast: contrastIssues(branding),
  };
}

/** Maps the definer function's codes: HL409 stale published version, HL422 not a draft / immutable row. */
async function guardedConfig<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    const code = (e as { code?: string } | null)?.code;
    if (code === 'HL409') throw new ApiError('STALE_VERSION');
    if (code === 'HL422') throw new ApiError('INVALID_TRANSITION');
    throw fromPg(e) ?? e;
  }
}

/**
 * F01 tenant configuration on the admin host (CLAUDE.md §4): versioned drafts, preview data with contrast report,
 * publish with optimistic check, rollback as a new version. Every change is audited; no arbitrary CSS/HTML/JS is accepted.
 */
@Controller('api/v1/admin/config')
@Surface('admin')
export class ConfigController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  async list(@Req() req: Request): Promise<AdminConfigView> {
    return this.run(req, async (tx) => {
      const rows = (await tx.query<Row>(SQL_ALL)).rows;
      const published = rows.find((r) => r.status === 'published') ?? (await tx.query<Row>(SQL_PUBLISHED)).rows[0];
      if (!published) throw new ApiError('TENANT_UNAVAILABLE');
      return { published: view(published), versions: rows.map(view) };
    });
  }

  /** New draft copied from the published version (or from `fromVersionId`). */
  @Post('drafts')
  @HttpCode(201)
  async createDraft(@Req() req: Request, @Body() body: unknown): Promise<ConfigVersion> {
    const input = parse(configDraftCreateSchema, body ?? {});
    return this.run(req, async (tx, audit) => {
      const r = await this.newDraftFrom(tx, req, input.fromVersionId);
      await audit('config.draft', r.id);
      return view(r);
    });
  }

  @Put('drafts/:id')
  @HttpCode(200)
  async updateDraft(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<ConfigVersion> {
    const input = parse(configDraftUpdateSchema, body);
    return this.run(req, async (tx, audit) => {
      const cur = await this.find(tx, id);
      if (cur.status !== 'draft') throw new ApiError('INVALID_TRANSITION');
      if (cur.revision !== input.revision) throw new ApiError('STALE_VERSION');
      const priv = privateConfigSchema.parse(cur.private_config);
      const next = privateConfigSchema.parse({ features: input.features, secretRefs: priv.secretRefs });
      // Conditional on the revision: a concurrent edit or publish makes this a no-op → STALE_VERSION, never a lost update.
      const u = await tx.query(
        `UPDATE app.tenant_config_versions SET public_branding = $2, private_config = $3, revision = revision + 1
         WHERE id = $1 AND revision = $4 AND status = 'draft'`,
        [id, JSON.stringify(input.branding), JSON.stringify(next), input.revision],
      );
      if (u.rowCount !== 1) throw new ApiError('STALE_VERSION');
      await audit('config.update', id);
      return view((await tx.query<Row>(SQL_ONE, [id])).rows[0]!);
    });
  }

  @Post('drafts/:id/publish')
  @HttpCode(200)
  async publish(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<ConfigVersion> {
    const input = parse(configPublishSchema, body);
    return this.run(req, async (tx, audit) => {
      const cur = await this.find(tx, id);
      if (contrastIssues(publicBrandingSchema.parse(cur.public_branding)).length > 0) throw new ApiError('VALIDATION_FAILED');
      await tx.query('SELECT app.publish_config($1, $2)', [id, input.expectedPublishedVersion]);
      await audit('config.publish', id);
      return view((await tx.query<Row>(SQL_ONE, [id])).rows[0]!);
    });
  }

  /** Rollback = a new version with an earlier version's branding and features, published in the same transaction. */
  @Post('versions/:id/rollback')
  @HttpCode(200)
  async rollback(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<ConfigVersion> {
    const input = parse(configPublishSchema, body);
    return this.run(req, async (tx, audit) => {
      const draft = await this.newDraftFrom(tx, req, id);
      if (contrastIssues(publicBrandingSchema.parse(draft.public_branding)).length > 0) throw new ApiError('VALIDATION_FAILED');
      await tx.query('SELECT app.publish_config($1, $2)', [draft.id, input.expectedPublishedVersion]);
      await audit('config.rollback', draft.id);
      return view((await tx.query<Row>(SQL_ONE, [draft.id])).rows[0]!);
    });
  }

  private async newDraftFrom(tx: Tx, req: Request, fromId?: string): Promise<Row> {
    const src = fromId ? await this.find(tx, fromId) : (await tx.query<Row>(SQL_PUBLISHED)).rows[0];
    const published = (await tx.query<Row>(SQL_PUBLISHED)).rows[0];
    if (!src || !published) throw new ApiError('NOT_FOUND');
    // Secret references always come from the published version, never from history or the client.
    const priv = privateConfigSchema.parse({
      features: privateConfigSchema.parse(src.private_config).features,
      secretRefs: privateConfigSchema.parse(published.private_config).secretRefs,
    });
    const r = await tx.query<{ id: string }>(
      `INSERT INTO app.tenant_config_versions (tenant_id, version, public_branding, private_config, created_by)
       SELECT $1, coalesce(max(version), 0) + 1, $2, $3, $4 FROM app.tenant_config_versions RETURNING id`,
      [req.tenant!.id, JSON.stringify(src.public_branding), JSON.stringify(priv), req.actor!.userId],
    );
    return (await tx.query<Row>(SQL_ONE, [r.rows[0]!.id])).rows[0]!;
  }

  /** Plain read (row locks are taken by the conditional UPDATE and by publish_config). Other tenants' ids: 404. */
  private async find(tx: Tx, id: string): Promise<Row> {
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const r = await tx.query<Row>(SQL_ONE, [id]);
    if (!r.rows[0]) throw new ApiError('NOT_FOUND');
    return r.rows[0];
  }

  private async run<T>(req: Request, fn: (tx: Tx, audit: (action: string, id: string) => Promise<void>) => Promise<T>): Promise<T> {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'config');
    const tenantId = req.tenant!.id;
    return guardedConfig(
      this.db.withTenant({ tenantId, userId: actor.userId }, (tx) =>
        fn(tx, (action, resourceId) =>
          auditTx(tx, { tenantId, actorUserId: actor.userId, action, resourceType: 'config', resourceId, result: 'allowed', correlationId: req.correlationId! }),
        ),
      ),
    );
  }
}
