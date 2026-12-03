import type { Database } from '../../db/database.js';
import { errorFields, log } from '../../http/log.js';

/** F10 retention (worker identity, migration 0011): purges expired sessions, stale idempotency keys, old notification records. */
export async function runRetentionOnce(workerDb: Database): Promise<{ sessions: number; idempotencyKeys: number; notifications: number }> {
  const r = await workerDb.withoutTenant((tx) => tx.query<{ sessions: number; idempotency_keys: number; notifications: number }>('SELECT * FROM app.retention_purge()'));
  const row = r.rows[0]!;
  return { sessions: row.sessions, idempotencyKeys: row.idempotency_keys, notifications: row.notifications };
}

/** Hourly retention pass; errors are logged (counts only, never data). */
export function startRetentionJob(workerDb: Database, intervalMs = 3_600_000): () => void {
  const t = setInterval(() => {
    runRetentionOnce(workerDb)
      .then((c) => log('info', 'retention_pass', c))
      .catch((e: unknown) => log('error', 'retention_error', errorFields(e)));
  }, intervalMs);
  t.unref();
  return () => clearInterval(t);
}
