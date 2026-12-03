import { Body, Controller, Get, Inject, Param, Post, Put, Req, Res } from '@nestjs/common';
import { branchCreateSchema, branchUpdateSchema, type Branch } from '@hl/contracts';
import type { Request, Response } from 'express';
import { Database } from '../../db/database.js';
import { ApiError, fromPg } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { SQL_BRANCH_FOR_UPDATE, SQL_BRANCHES_ALL, toBranch, type BranchRow } from '../catalog/index.js';
import { requirePermission } from '../identity/index.js';

/** Maps the branch guard's default-branch refusal (HL422) as well as the usual PostgreSQL errors. */
async function guardedBranch<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if ((e as { code?: string } | null)?.code === 'HL422') throw new ApiError('INVALID_TRANSITION');
    throw fromPg(e) ?? e;
  }
}

/** D-22 branch management. Admin surface, tenant admins only; versioned edits; deactivate instead of delete; every write audited. */
@Controller('api/v1/admin/branches')
@Surface('admin')
export class BranchesController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  async list(@Req() req: Request): Promise<{ items: Branch[] }> {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'branch');
    return this.db.withTenant({ tenantId: req.tenant!.id, userId: actor.userId }, async (tx) => {
      const r = await tx.query<BranchRow>(SQL_BRANCHES_ALL);
      return { items: r.rows.map(toBranch) };
    });
  }

  @Post()
  async create(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() body: unknown): Promise<Branch> {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'branch');
    const input = parse(branchCreateSchema, body);
    const tenantId = req.tenant!.id;
    const out = await guardedBranch(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const r = await tx.query<BranchRow>(
          `INSERT INTO app.branches (tenant_id, code, name_ar, name_en, address_ar, address_en, phone) VALUES ($1,$2,$3,$4,$5,$6,$7)
           RETURNING id, code, name_ar, name_en, address_ar, address_en, phone, is_default, status, version`,
          [tenantId, input.code, input.name.ar, input.name.en, input.address?.ar ?? null, input.address?.en ?? null, input.phone ?? null],
        );
        const b = r.rows[0]!;
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'branch.create', resourceType: 'branch', resourceId: b.id, result: 'allowed', correlationId: req.correlationId! });
        return toBranch(b);
      }),
    );
    res.status(201);
    return out;
  }

  @Put(':id')
  async update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<Branch> {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'branch');
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    const input = parse(branchUpdateSchema, body);
    const tenantId = req.tenant!.id;
    return guardedBranch(
      this.db.withTenant({ tenantId, userId: actor.userId }, async (tx) => {
        const cur = await tx.query<BranchRow>(SQL_BRANCH_FOR_UPDATE, [id]);
        const b = cur.rows[0];
        if (!b) throw new ApiError('NOT_FOUND');
        if (b.version !== input.version) throw new ApiError('STALE_VERSION');
        const r = await tx.query<BranchRow>(
          `UPDATE app.branches SET name_ar = $2, name_en = $3, address_ar = $4, address_en = $5, phone = $6, status = $7,
             version = version + 1, updated_at = now()
           WHERE id = $1 RETURNING id, code, name_ar, name_en, address_ar, address_en, phone, is_default, status, version`,
          [
            id,
            input.name?.ar ?? b.name_ar,
            input.name?.en ?? b.name_en,
            input.address ? (input.address.ar ?? null) : b.address_ar,
            input.address ? (input.address.en ?? null) : b.address_en,
            input.phone === undefined ? b.phone : input.phone,
            input.status ?? b.status,
          ],
        );
        await auditTx(tx, { tenantId, actorUserId: actor.userId, action: 'branch.update', resourceType: 'branch', resourceId: id, result: 'allowed', correlationId: req.correlationId! });
        return toBranch(r.rows[0]!);
      }),
    );
  }
}
