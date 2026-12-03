/** Browser-side helpers. Same-origin only; attach CSRF and (for creates) an Idempotency-Key. No PHI in URLs. */
export interface ApiOutcome<T> {
  ok: boolean;
  status: number;
  data?: T;
  code?: string;
}

export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** D-50: dispatched after each authenticated request the server answered, so the inactivity warning restarts its clock. */
export const SERVER_ACTIVITY_EVENT = 'hl:server-activity';
/** D-62 (Fix 3): dispatched when the last in-flight write has settled; the inactivity reload waits for it. */
export const WRITES_SETTLED_EVENT = 'hl:writes-settled';
let writesInFlight = 0;
/** D-62 (Fix 3): how many writes are in flight right now (the inactivity reload never interrupts a save). */
export const pendingWrites = (): number => writesInFlight;

export async function apiSend<T>(
  method: 'POST' | 'PUT' | 'PATCH',
  path: string,
  body: unknown,
  opts: { csrfToken: string; idempotencyKey?: string },
): Promise<ApiOutcome<T>> {
  writesInFlight += 1;
  try {
    const r = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        'x-csrf-token': opts.csrfToken,
        ...(opts.idempotencyKey ? { 'idempotency-key': opts.idempotencyKey } : {}),
      },
      body: JSON.stringify(body),
    });
    const json = r.status === 204 ? null : ((await r.json().catch(() => null)) as unknown);
    if (r.status !== 401) window.dispatchEvent(new Event(SERVER_ACTIVITY_EVENT)); // D-50: the server saw activity; restart the inactivity clock
    if (r.ok) return { ok: true, status: r.status, data: json as T };
    const code = (json as { error?: { code?: string } } | null)?.error?.code;
    return { ok: false, status: r.status, ...(code ? { code } : {}) };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK' };
  } finally {
    writesInFlight -= 1;
    if (writesInFlight === 0 && typeof window !== 'undefined') window.dispatchEvent(new Event(WRITES_SETTLED_EVENT));
  }
}

/** Transport failures where the server may or may not have committed: status 0 (network) or a gateway error. */
const uncertainStatus = (s: number) => s === 0 || s === 502 || s === 503 || s === 504;

export interface ReconciledOutcome<T> extends ApiOutcome<T> {
  /** Every attempt failed in transport: the result is unknown and must be read back from the server, never guessed. */
  uncertain: boolean;
}

/**
 * Lost-response reconciliation (ADR-0010 §5). Retries ONE user intent with the SAME Idempotency-Key, so a write that
 * committed but whose response was lost is replayed by the server instead of repeated. The key lives only in memory.
 * `onChecking` lets the UI say "Checking…" instead of showing a failure. Not an offline queue: it gives up quickly.
 */
export async function sendReconciled<T>(
  method: 'POST' | 'PUT' | 'PATCH',
  path: string,
  body: unknown,
  opts: { csrfToken: string; idempotencyKey: string; onChecking?: () => void; delaysMs?: readonly number[] },
): Promise<ReconciledOutcome<T>> {
  const delays = opts.delaysMs ?? [800, 2000, 4000];
  let r = await apiSend<T>(method, path, body, opts);
  for (const d of delays) {
    if (!uncertainStatus(r.status)) break;
    opts.onChecking?.();
    await new Promise((res) => setTimeout(res, d));
    r = await apiSend<T>(method, path, body, opts);
  }
  return { ...r, uncertain: uncertainStatus(r.status) };
}

/** Reads the current server state of one own appointment after an uncertain write (no-store, same origin). */
export async function readAppointment<T>(id: string): Promise<T | null> {
  try {
    const r = await fetch(`/api/v1/appointments/${encodeURIComponent(id)}`, { credentials: 'same-origin', cache: 'no-store' });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

export { earlyInput, useEarlyInput } from './early-input.js';
export { errorMessage, useServerAction } from './server-action.js';
