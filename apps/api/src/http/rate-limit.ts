import { createHmac } from 'node:crypto';
import { Redis } from 'ioredis';
import { log } from './log.js';

/**
 * Fixed-window in-memory limiter, per API task. Since D-60 it is only the local fallback inside `SharedLimiter` (degraded mode, shadow mode,
 * and local development without a store).
 */
class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  allow(key: string, now = Date.now()): boolean {
    const cur = this.hits.get(key);
    if (!cur || cur.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs });
      if (this.hits.size > 50_000) this.sweep(now);
      return true;
    }
    cur.count += 1;
    return cur.count <= this.limit;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private sweep(now: number): void {
    for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
  }
}

/** D-51 (9): the throttle key for the caller — its address, or the separate `unresolved` group when the BFF could not resolve one. */
export function clientKey(req: { clientIp?: string | undefined }): string {
  return req.clientIp ?? 'unresolved';
}

/** D-60: the limits (unchanged values; see ADR-0015 §1). */
export const LIMITS = {
  login: { limit: 20, windowMs: 60_000 },
  callback: { limit: 20, windowMs: 60_000 },
  availability: { limit: 120, windowMs: 60_000 },
  booking: { limit: 30, windowMs: 60_000 },
  search: { limit: 30, windowMs: 60_000 },
  export: { limit: 5, windowMs: 3_600_000 },
  /** ADR-0015 slice 2: every sign-in start on one tenant, whatever the address (a botnet cannot fan out under the per-address limit). */
  signin_tenant: { limit: 600, windowMs: 60_000 },
  /** ADR-0015 slice 2: completed IdP sign-ins per account; going over locks the account (password and code failures count at the IdP). */
  account_signin: { limit: 10, windowMs: 900_000 },
} as const;
export type LimitName = keyof typeof LIMITS;
type Spec = { limit: number; windowMs: number };
export type Subject = { kind: 'ip'; value: string | undefined } | { kind: 'user'; value: string } | { kind: 'tenant' };

/**
 * ADR-0015 §2.2: sliding-window counter in one atomic script. The window position comes from the store's clock (`TIME`), so API tasks with
 * skewed clocks share the same window. Estimate = previous window × unelapsed fraction + current window; refused at or above the limit.
 * Keys share a hash tag (`{tenant}`) so the script stays single-slot on a cluster.
 */
const SLIDING_WINDOW_LUA = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local w = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local cur = math.floor(now / w)
local elapsed = (now % w) / w
local ck = KEYS[1] .. ':' .. cur
local prev = tonumber(redis.call('GET', KEYS[1] .. ':' .. (cur - 1)) or '0')
local c = tonumber(redis.call('GET', ck) or '0')
if prev * (1 - elapsed) + c >= limit then return 0 end
if redis.call('INCR', ck) == 1 then redis.call('PEXPIRE', ck, w * 2) end
return 1
`;

type LimiterClient = Redis & { rlSliding(key: string, windowMs: number, limit: number): Promise<number> };

export interface SharedLimiterOptions {
  /** Valkey-compatible endpoint (D-68: standard protocol, no cloud-specific API). Absent → local limits only (development). */
  url?: string | undefined;
  /** `enforce`: the store decides; `shadow`: local limits decide, the store is evaluated and disagreements reported (ADR-0015 §2.7). */
  mode: 'memory' | 'shadow' | 'enforce';
  /** HMAC for client addresses (no raw IP in any key); the key id is part of the key, so rotating it starts fresh counters (§2.3). */
  hash: { secret: string; keyId: string };
  /** Hard budget per store call (§2.5: single-digit milliseconds in production). */
  timeoutMs: number;
  /** Store key recording the active HMAC key id (§2.3 rotation alarm). Tests use their own namespace. */
  metaKey?: string;
  /** Called once when this instance finds a different (or no) recorded key id: per-address counters restart (§2.3). */
  onRotation?: (from: string | null, to: string) => void;
  overrides?: Partial<Record<LimitName, Spec>>;
  onDegraded?: (event: 'rate_limit_degraded' | 'rate_limit_recovered') => void;
  onDiscrepancy?: (limit: LimitName) => void;
}

const BREAKER_FAILURES = 3;
const BREAKER_COOLDOWN_MS = 10_000;

/**
 * D-60 / ADR-0015: rate limits shared by every API task through a Valkey-compatible store. Degraded mode (store unreachable or slow): the
 * existing per-task limits apply — never unlimited — an alarm event is raised, and after repeated failures a circuit breaker stops calling
 * the store for a cool-down.
 */
const INTERNAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SharedLimiter {
  private readonly client: LimiterClient | null;
  private readonly local = new Map<LimitName, RateLimiter>();
  private failures = 0;
  private openUntil = 0;
  private degraded = false;
  private keyRecorded = false;

  constructor(private readonly o: SharedLimiterOptions) {
    this.client =
      o.url && o.mode !== 'memory'
        ? (new Redis(o.url, {
            commandTimeout: o.timeoutMs,
            connectTimeout: Math.max(o.timeoutMs, 1_000),
            enableOfflineQueue: false,
            maxRetriesPerRequest: 0,
            lazyConnect: false,
            retryStrategy: () => 1_000,
          }) as LimiterClient)
        : null;
    this.client?.on('error', () => undefined); // failures are handled per call (degraded mode); never crash the API
    this.client?.defineCommand('rlSliding', { numberOfKeys: 1, lua: SLIDING_WINDOW_LUA });
  }

  private spec(name: LimitName): Spec {
    return this.o.overrides?.[name] ?? LIMITS[name];
  }

  private key(name: LimitName, tenantId: string, s: Subject): string {
    // R15 Fix 1: per-user keys use the stable internal id only — never an email or phone number (minimum necessary, stable across changes).
    if (s.kind === 'user' && !INTERNAL_ID.test(s.value)) throw new Error('rate-limit user subject must be the internal user id');
    const subject =
      s.kind === 'tenant'
        ? 'all'
        : s.kind === 'user'
        ? `u:${s.value}`
        : s.value === undefined
          ? 'unresolved'
          : `ip:${this.o.hash.keyId}:${createHmac('sha256', this.o.hash.secret).update(s.value).digest('hex').slice(0, 32)}`;
    return `rl:{${tenantId}}:${name}:${subject}`;
  }

  private localAllow(name: LimitName, key: string): boolean {
    let l = this.local.get(name);
    if (!l) {
      const sp = this.spec(name);
      l = new RateLimiter(sp.limit, sp.windowMs);
      this.local.set(name, l);
    }
    return l.allow(key);
  }

  /** While the connection is being established, wait for it — within the same budget (a cold task must not start in degraded mode). */
  private async ready(client: LimiterClient): Promise<void> {
    if (client.status === 'ready') return;
    if (client.status !== 'connecting' && client.status !== 'connect' && client.status !== 'wait') throw new Error('store not connected');
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('store connect timeout')), Math.max(this.o.timeoutMs, 250));
      client.once('ready', () => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  /**
   * ADR-0015 §2.3 / R15: rotating the HMAC key restarts every per-address counter (new hashes). That must never be silent: the first store
   * call of each instance records the active key id and, if it changed, raises `rate_limit_hash_key_rotated` (paging alarm source).
   * Key ids are labels, not secrets. One extra round trip, once per instance, inside the same timeout budget.
   */
  private async recordHashKey(client: LimiterClient): Promise<void> {
    const to = this.o.hash.keyId;
    const from = (await client.set(this.o.metaKey ?? 'rl:meta:hash-key-id', to, 'GET')) as string | null;
    this.keyRecorded = true;
    if (from === to) return;
    log('warn', 'rate_limit_hash_key_rotated', { code: to, reason: from ?? 'none' });
    this.o.onRotation?.(from, to);
  }

  private async storeAllow(name: LimitName, key: string): Promise<boolean | null> {
    if (!this.client || Date.now() < this.openUntil) return null;
    try {
      await this.ready(this.client);
      if (!this.keyRecorded) await this.recordHashKey(this.client);
      const sp = this.spec(name);
      const r = await this.client.rlSliding(key, sp.windowMs, sp.limit);
      this.failures = 0;
      if (this.degraded) {
        this.degraded = false;
        log('warn', 'rate_limit_recovered');
        this.o.onDegraded?.('rate_limit_recovered');
      }
      return r === 1;
    } catch (e) {
      this.failures += 1;
      if (this.failures >= BREAKER_FAILURES) this.openUntil = Date.now() + BREAKER_COOLDOWN_MS;
      if (!this.degraded) {
        this.degraded = true;
        // Paging alarm source (ADR-0015 §2.5): a metric filter on this event pages on-call; it is not just a log line.
        log('error', 'rate_limit_degraded', { name: e instanceof Error ? e.name : 'unknown' });
        this.o.onDegraded?.('rate_limit_degraded');
      }
      return null;
    }
  }

  async allow(name: LimitName, tenantId: string, subject: Subject): Promise<boolean> {
    const key = this.key(name, tenantId, subject);
    if (this.o.mode === 'memory') return this.localAllow(name, key);
    if (this.o.mode === 'shadow') {
      const local = this.localAllow(name, key);
      const store = await this.storeAllow(name, key);
      if (store !== null && store !== local) {
        log('warn', 'rate_limit_discrepancy', { code: name });
        this.o.onDiscrepancy?.(name);
      }
      return local;
    }
    const store = await this.storeAllow(name, key);
    return store ?? this.localAllow(name, key);
  }

  /**
   * ADR-0015 slice 2: restart one subject's counter (an admin unlock must not leave the account over its limit, locking it again at once).
   * Clears the shared windows and this instance's local fallback; other instances' local fallbacks only matter in degraded mode and expire
   * with their window.
   */
  async reset(name: LimitName, tenantId: string, subject: Subject): Promise<void> {
    const key = this.key(name, tenantId, subject);
    this.local.get(name)?.reset(key);
    if (!this.client || this.o.mode === 'memory' || Date.now() < this.openUntil) return;
    try {
      await this.ready(this.client);
      const w = this.spec(name).windowMs;
      const t = await this.client.time();
      const cur = Math.floor((Number(t[0]) * 1000 + Math.floor(Number(t[1]) / 1000)) / w);
      await this.client.del(`${key}:${cur}`, `${key}:${cur - 1}`);
    } catch {
      // Degraded store: the counter expires with its window; the durable lock decision lives in PostgreSQL, not here.
    }
  }

  breakerOpen(): boolean {
    return Date.now() < this.openUntil;
  }

  /** Test and operations aid: keys matching a pattern (SCAN, never KEYS). */
  async debugKeys(pattern: string): Promise<string[]> {
    if (!this.client) return [];
    const out: string[] = [];
    let cursor = '0';
    do {
      const [next, keys] = await this.client.scan(cursor, 'MATCH', pattern, 'COUNT', 500);
      cursor = next;
      out.push(...keys);
    } while (cursor !== '0');
    return out;
  }

  async close(): Promise<void> {
    this.client?.disconnect();
  }
}
