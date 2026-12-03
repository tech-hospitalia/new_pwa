/**
 * Structured logger with an allowlist of fields. Anything not allowlisted is dropped, so PHI, tokens, cookies,
 * query strings and bodies cannot be logged by accident (risk R-06).
 */
const ALLOWED = new Set([
  'correlationId',
  'method',
  'route',
  'status',
  'durationMs',
  'tenantSlug',
  'code',
  'name',
  'port',
  'reason',
]);

/**
 * ADR-0014 §11 (E-14): what may be logged about an error — its class name and a short identifier code (a PostgreSQL SQLSTATE or an API
 * error code). Never its message: error text can quote input values (a constraint violation quotes the row; a driver error the query).
 */
export function errorFields(e: unknown): { name: string; code?: string } {
  if (!(e instanceof Error)) return { name: typeof e };
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? { name: e.name, code } : { name: e.name };
}

export function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, unknown> = {}): void {
  if (process.env.HL_SILENT_LOGS === 'true' && level === 'info') return;
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) if (ALLOWED.has(k) && v !== undefined) safe[k] = v;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...safe });
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
}
