import type { Tx } from '../../db/database.js';
import type { Database } from '../../db/database.js';
import { errorFields, log } from '../../http/log.js';

export interface AuditEntry {
  tenantId: string | null;
  actorUserId?: string | undefined;
  action: string;
  resourceType: string;
  resourceId?: string | undefined;
  purpose?: string | undefined;
  result: 'allowed' | 'denied' | 'error';
  correlationId: string;
}

const SQL = `INSERT INTO app.audit_events (tenant_id, actor_user_id, action, resource_type, resource_id, purpose, result, correlation_id)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`;

function params(e: AuditEntry) {
  return [e.tenantId, e.actorUserId ?? null, e.action, e.resourceType, e.resourceId ?? null, e.purpose ?? null, e.result, e.correlationId];
}

/** Records within an existing tenant transaction (atomic with the audited change). No clinical content. */
export async function auditTx(tx: Tx, e: AuditEntry): Promise<void> {
  await tx.query(SQL, params(e));
}

/** Records a denial in its own transaction (the request's transaction is not committed on denial). Never throws. */
export async function auditDenial(db: Database, e: AuditEntry): Promise<void> {
  try {
    const run = (tx: Tx) => tx.query(SQL, params(e)).then(() => undefined);
    if (e.tenantId) await db.withTenant({ tenantId: e.tenantId, userId: e.actorUserId }, run);
    else await db.withoutTenant(run);
  } catch (err) {
    log('error', 'audit_write_failed', { correlationId: e.correlationId, ...errorFields(err) });
  }
}
