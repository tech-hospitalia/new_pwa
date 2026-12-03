import { createHash } from 'node:crypto';
import type { Tx } from '../db/database.js';
import { ApiError } from '../http/errors.js';

export interface IdemResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

/** Canonical JSON (sorted keys) so semantically identical bodies hash identically. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

export function requireIdempotencyKey(header: unknown): string {
  if (typeof header !== 'string' || !/^[A-Za-z0-9_-]{8,100}$/.test(header)) throw new ApiError('VALIDATION_FAILED');
  return header;
}

/**
 * Idempotency bound to (tenant, actor, operation, key) and the request hash (CLAUDE.md §7).
 * - Same key + same request → stored response replayed, no second side effect.
 * - Same key + different request → IDEMPOTENCY_MISMATCH.
 * - Concurrent duplicates are serialised with a transaction-scoped advisory lock.
 * Only successful results are stored; a failed attempt can be retried with the same key.
 */
export async function withIdempotency<T>(
  tx: Tx,
  scope: { tenantId: string; userId: string; operation: string; key: string; request: unknown },
  run: () => Promise<{ status: number; body: T }>,
): Promise<IdemResult<T>> {
  const hash = createHash('sha256').update(canonical({ op: scope.operation, req: scope.request })).digest('hex');
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`${scope.tenantId}:${scope.userId}:${scope.operation}:${scope.key}`]);
  const prev = await tx.query<{ request_hash: string; status_code: number; response: T }>(
    `SELECT request_hash, status_code, response FROM app.idempotency_keys
     WHERE tenant_id = $1 AND actor_user_id = $2 AND operation = $3 AND idem_key = $4`,
    [scope.tenantId, scope.userId, scope.operation, scope.key],
  );
  const hit = prev.rows[0];
  if (hit) {
    if (hit.request_hash !== hash) throw new ApiError('IDEMPOTENCY_MISMATCH');
    return { status: hit.status_code, body: hit.response, replayed: true };
  }
  const out = await run();
  await tx.query(
    `INSERT INTO app.idempotency_keys (tenant_id, actor_user_id, operation, idem_key, request_hash, status_code, response)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [scope.tenantId, scope.userId, scope.operation, scope.key, hash, out.status, JSON.stringify(out.body)],
  );
  return { ...out, replayed: false };
}
