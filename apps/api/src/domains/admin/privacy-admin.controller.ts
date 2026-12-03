import { Body, Controller, Get, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { privacyCloseSchema, type PrivacyRequest } from '@hl/contracts';
import type { Request } from 'express';
import { Database, type Tx } from '../../db/database.js';
import { ApiError, fromPg } from '../../http/errors.js';
import { Surface } from '../../http/surface.js';
import { parse, uuid } from '../../shared/validation.js';
import { auditTx } from '../audit/index.js';
import { requirePermission } from '../identity/index.js';
import { acknowledgePrivacyRequest, closePrivacyRequest, toPrivacyRequest, type PrivacyRow } from '../patients/index.js';

const SQL_LIST = `SELECT r.id, r.kind, r.status, r.created_at, r.acknowledged_at, r.closed_at, r.resolution, pt.given_name, pt.family_name
  FROM app.privacy_requests r LEFT JOIN app.patients pt ON pt.tenant_id = r.tenant_id AND pt.user_id = r.user_id
  ORDER BY (r.status = 'closed'), r.created_at DESC LIMIT 100`;
const SQL_ONE = `SELECT r.id, r.kind, r.status, r.created_at, r.acknowledged_at, r.closed_at, r.resolution FROM app.privacy_requests r WHERE r.id = $1`;
const SQL_ONE_FOR_UPDATE = `SELECT r.id, r.kind, r.status, r.created_at, r.acknowledged_at, r.closed_at, r.resolution FROM app.privacy_requests r WHERE r.id = $1 FOR UPDATE`;

/** F10 request handling on the admin host: identity and status only, never clinical content. Every step audited. */
@Controller('api/v1/admin/privacy-requests')
@Surface('admin')
export class PrivacyAdminController {
  constructor(@Inject(Database) private readonly db: Database) {}

  @Get()
  async list(@Req() req: Request) {
    return this.run(req, async (tx) => ({
      items: (await tx.query<PrivacyRow & { given_name: string | null; family_name: string | null }>(SQL_LIST)).rows.map((r) => ({
        ...toPrivacyRequest(r),
        patient: { givenName: r.given_name ?? '', familyName: r.family_name ?? '' },
      })),
    }));
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  async acknowledge(@Req() req: Request, @Param('id') id: string): Promise<PrivacyRequest> {
    return this.transition(req, id, 'privacy.acknowledge', ['received'], (tx, userId) => acknowledgePrivacyRequest(tx, id, userId));
  }

  @Post(':id/close')
  @HttpCode(200)
  async close(@Req() req: Request, @Param('id') id: string, @Body() body: unknown): Promise<PrivacyRequest> {
    const input = parse(privacyCloseSchema, body);
    return this.transition(req, id, 'privacy.close', ['received', 'acknowledged'], (tx, userId) => closePrivacyRequest(tx, id, userId, input.resolution));
  }

  private async transition(req: Request, id: string, action: string, from: PrivacyRequest['status'][], apply: (tx: Tx, userId: string) => Promise<unknown>) {
    if (!uuid.safeParse(id).success) throw new ApiError('NOT_FOUND');
    return this.run(req, async (tx, userId, audit) => {
      const cur = (await tx.query<PrivacyRow>(SQL_ONE_FOR_UPDATE, [id])).rows[0];
      if (!cur) throw new ApiError('NOT_FOUND');
      if (!from.includes(cur.status)) throw new ApiError('INVALID_TRANSITION');
      await apply(tx, userId);
      await audit(action, id);
      return toPrivacyRequest((await tx.query<PrivacyRow>(SQL_ONE, [id])).rows[0]!);
    });
  }

  private async run<T>(req: Request, fn: (tx: Tx, userId: string, audit: (action: string, id: string) => Promise<void>) => Promise<T>): Promise<T> {
    const actor = await requirePermission(req, this.db, 'tenant.configure', 'privacy_request');
    const tenantId = req.tenant!.id;
    try {
      return await this.db.withTenant({ tenantId, userId: actor.userId }, (tx) =>
        fn(tx, actor.userId, (action, resourceId) =>
          auditTx(tx, { tenantId, actorUserId: actor.userId, action, resourceType: 'privacy_request', resourceId, result: 'allowed', correlationId: req.correlationId! }),
        ),
      );
    } catch (e) {
      if ((e as { code?: string } | null)?.code === 'HL422') throw new ApiError('INVALID_TRANSITION');
      throw fromPg(e) ?? e;
    }
  }
}
