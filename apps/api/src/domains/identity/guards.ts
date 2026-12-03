import { can, type Permission } from '@hl/domain';
import type { Request } from 'express';
import { auditDenial } from '../audit/index.js';
import type { Database } from '../../db/database.js';
import type { Actor, ResolvedTenant } from '../../http/context.js';
import { ApiError } from '../../http/errors.js';

export function requireTenant(req: Request): ResolvedTenant {
  if (!req.tenant) throw new ApiError('NOT_FOUND');
  return req.tenant;
}

export function requireActor(req: Request): Actor {
  requireTenant(req);
  if (!req.actor) throw new ApiError('UNAUTHENTICATED');
  return req.actor;
}

/** Deny by default; denials are audited (CLAUDE.md AT02). */
export async function requirePermission(req: Request, db: Database, permission: Permission, resourceType: string): Promise<Actor> {
  const actor = requireActor(req);
  if (!can(actor.roles, permission)) {
    await auditDenial(db, {
      tenantId: req.tenant!.id,
      actorUserId: actor.userId,
      action: permission,
      resourceType,
      result: 'denied',
      correlationId: req.correlationId!,
    });
    throw new ApiError('FORBIDDEN');
  }
  return actor;
}
