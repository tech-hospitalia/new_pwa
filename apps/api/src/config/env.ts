import { parseInternalKeys } from '../http/internal-auth.js';
import { z } from 'zod';
import { parsePeerEntry } from '../http/trusted-peers.js';

const csv = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  );

/** The login role of a PostgreSQL URL, or null when it cannot be determined unambiguously (bad URL, `?user=` override). */
function dbRole(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.searchParams.has('user')) return null;
    return decodeURIComponent(u.username) || null;
  } catch {
    return null;
  }
}

/** `limit/seconds`, both positive integers (ADR-0015 slice 2). */
const limitSpec = z
  .string()
  .regex(/^[1-9][0-9]{0,5}\/[1-9][0-9]{0,5}$/, 'must be limit/seconds, e.g. 20/60')
  .transform((v) => {
    const [limit, seconds] = v.split('/').map(Number) as [number, number];
    return { limit, windowMs: seconds * 1000 };
  })
  .optional();

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().url(),
    AUTH_ISSUER: z.string().url(),
    AUTH_CLIENT_ID: z.string().min(1),
    AUTH_CLIENT_SECRET: z.string().min(16),
    SESSION_SECRET: z.string().min(32),
    TRUSTED_PROXY_IPS: csv,
    /** R-14: shared secret for BFF→API request signatures (from the secret manager). Required in production. */
    INTERNAL_PROXY_SECRET: z.string().min(32).optional(),
    /** D-51 (8): v2 signing keys, `kid=surface:secret[,…]` (from the secret manager); current and previous keys for rotation. Required in production. */
    INTERNAL_PROXY_KEYS: z.string().optional(),
    /** D-51 (8): until this instant the API still accepts v1 signatures (INTERNAL_PROXY_SECRET); absent or past means v1 is refused. */
    INTERNAL_AUTH_V1_UNTIL: z.string().datetime({ offset: true }).optional(),
    COOKIE_INSECURE_DEV: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    /**
     * ADR-0014 (E-2): the address the API listens on. Loopback by default (local and CI); production must name it explicitly, because a
     * separate API service behind an internal load balancer must bind a reachable address (network access is then limited by security groups).
     */
    API_HOST: z.string().regex(/^[A-Za-z0-9.:[\]-]{1,64}$/).optional(),
    /** Outbox worker identity (hl_worker, R-20). Required when the in-process worker runs. */
    WORKER_DATABASE_URL: z.string().url().optional(),
    OUTBOX_WORKER: z.enum(['on', 'off']).default('on'),
    /** D-60 / ADR-0015: where rate limits are counted. `memory` (per task; local development, and the interim single-task rule), `shadow`, `enforce`. */
    RATE_LIMIT_MODE: z.enum(['memory', 'shadow', 'enforce']).default('memory'),
    /** D-60 / D-68: a Valkey-compatible endpoint (redis:// or rediss://); required for shadow and enforce. */
    RATE_LIMIT_STORE_URL: z.string().regex(/^rediss?:\/\//).optional(),
    /** D-60: HMAC secret for client addresses in limiter keys (no raw IP stored); required for shadow and enforce. */
    RATE_LIMIT_HASH_SECRET: z.string().min(32).optional(),
    /** D-60: id of the current hash secret; rotating secret and id resets per-IP counters (documented, alarmed). */
    RATE_LIMIT_HASH_KEY_ID: z.string().regex(/^[A-Za-z0-9_-]{1,16}$/).default('k1'),
    /** D-60 (R6): hard budget per store call; single-digit milliseconds in production. */
    RATE_LIMIT_TIMEOUT_MS: z.coerce.number().int().min(1).max(1000).default(8),
    /**
     * ADR-0015 slice 2: limit values are configuration, `limit/seconds` (e.g. `20/60`). Absent → the defaults in http/rate-limit.ts.
     * Per address: LOGIN, CALLBACK, AVAILABILITY. Per account: BOOKING, SEARCH, EXPORT, ACCOUNT_SIGNIN. Per tenant: SIGNIN_TENANT.
     */
    RATE_LIMIT_LOGIN: limitSpec,
    RATE_LIMIT_CALLBACK: limitSpec,
    RATE_LIMIT_AVAILABILITY: limitSpec,
    RATE_LIMIT_BOOKING: limitSpec,
    RATE_LIMIT_SEARCH: limitSpec,
    RATE_LIMIT_EXPORT: limitSpec,
    RATE_LIMIT_SIGNIN_TENANT: limitSpec,
    RATE_LIMIT_ACCOUNT_SIGNIN: limitSpec,
    /** ADR-0015 slice 2: how long a sign-in-rate lock lasts unless a tenant admin unlocks it first; 0 = until unlocked. */
    RATE_LIMIT_ACCOUNT_LOCK_MINUTES: z.coerce.number().int().min(0).max(10_080).default(30),
    /** D-24: the release under clinical-owner review, published by the deployment pipeline (never from the browser). */
    RELEASE_ID: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/).optional(),
    /** D-24: path to the release manifest (summary and open blockers, bilingual); validated at start-up. */
    RELEASE_MANIFEST: z.string().min(1).optional(),
    STREAM_API_KEY: z.string().optional(),
    STREAM_API_SECRET: z.string().optional(),
    PAYMENT_PROVIDER_SECRET: z.string().optional(),
    NOTIFICATION_PROVIDER_SECRET: z.string().optional(),
  })
  .superRefine((e, ctx) => {
    // D-51 (8) amendment: the v1 transition ends at most 90 days after start-up; a distant or open end would make it permanent.
    if (e.INTERNAL_AUTH_V1_UNTIL && Date.parse(e.INTERNAL_AUTH_V1_UNTIL) > Date.now() + 90 * 86_400_000) {
      ctx.addIssue({ code: 'custom', path: ['INTERNAL_AUTH_V1_UNTIL'], message: 'must be at most 90 days ahead (D-51)' });
    }
    if (e.RATE_LIMIT_MODE !== 'memory') {
      if (!e.RATE_LIMIT_STORE_URL) ctx.addIssue({ code: 'custom', path: ['RATE_LIMIT_STORE_URL'], message: 'required when RATE_LIMIT_MODE is shadow or enforce (D-60)' });
      if (!e.RATE_LIMIT_HASH_SECRET) ctx.addIssue({ code: 'custom', path: ['RATE_LIMIT_HASH_SECRET'], message: 'required when RATE_LIMIT_MODE is shadow or enforce (D-60)' });
      if (e.NODE_ENV === 'production' && e.RATE_LIMIT_STORE_URL && !e.RATE_LIMIT_STORE_URL.startsWith('rediss://'))
        ctx.addIssue({ code: 'custom', path: ['RATE_LIMIT_STORE_URL'], message: 'must use TLS (rediss://) in production (ADR-0015)' });
    }
    if (e.INTERNAL_PROXY_KEYS) {
      try {
        parseInternalKeys(e.INTERNAL_PROXY_KEYS);
      } catch {
        ctx.addIssue({ code: 'custom', path: ['INTERNAL_PROXY_KEYS'], message: 'each entry must be kid=surface:secret (known surface, secret ≥ 32 characters)' });
      }
    }
    // D-14: exact addresses or CIDR ranges; malformed entries fail start-up, and production refuses a catch-all range.
    for (const entry of e.TRUSTED_PROXY_IPS) {
      const p = parsePeerEntry(entry);
      if (!p) ctx.addIssue({ code: 'custom', path: ['TRUSTED_PROXY_IPS'], message: 'each entry must be an IP address or CIDR range' });
      else if (p.prefix === 0 && e.NODE_ENV === 'production') ctx.addIssue({ code: 'custom', path: ['TRUSTED_PROXY_IPS'], message: 'a catch-all range is not allowed in production' });
    }
    if (e.NODE_ENV === 'production') {
      if (!e.API_HOST) ctx.addIssue({ code: 'custom', path: ['API_HOST'], message: 'required in production (bind address; ADR-0014)' });
      if (!e.INTERNAL_PROXY_KEYS) ctx.addIssue({ code: 'custom', path: ['INTERNAL_PROXY_KEYS'], message: 'required in production (R-14, D-51)' });
      if (e.INTERNAL_PROXY_SECRET && !e.INTERNAL_AUTH_V1_UNTIL)
        ctx.addIssue({ code: 'custom', path: ['INTERNAL_AUTH_V1_UNTIL'], message: 'the v1 secret is allowed in production only with an end date for the transition (D-51)' });
      if (e.COOKIE_INSECURE_DEV) ctx.addIssue({ code: 'custom', path: ['COOKIE_INSECURE_DEV'], message: 'not allowed in production' });
      if (!e.AUTH_ISSUER.startsWith('https://')) ctx.addIssue({ code: 'custom', path: ['AUTH_ISSUER'], message: 'must be https in production' });
      // D-60 R15: a hard single-digit-millisecond store budget — a slow store must never slow sign-in (ADR-0015 §2.5).
      if (e.RATE_LIMIT_TIMEOUT_MS > 9)
        ctx.addIssue({ code: 'custom', path: ['RATE_LIMIT_TIMEOUT_MS'], message: 'must be at most 9 ms in production (ADR-0015 §2.5)' });
      // Duo MR!1: compare the parsed role name with the one allowed role (a pattern match missed `postgres:secret@`).
      if (e.WORKER_DATABASE_URL && dbRole(e.WORKER_DATABASE_URL) !== 'hl_worker')
        ctx.addIssue({ code: 'custom', path: ['WORKER_DATABASE_URL'], message: 'worker must use the hl_worker role' });
      if (dbRole(e.DATABASE_URL) !== 'hl_app')
        ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'runtime must use the hl_app role (not the migration or superuser role)' });
    }
  });

export type Env = Omit<z.infer<typeof schema>, 'API_HOST'> & { API_HOST: string };

/** Validates on startup and fails closed. Never logs values — only the failing keys. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid configuration (fail closed): ${keys.join('; ')}`);
  }
  return { ...parsed.data, API_HOST: parsed.data.API_HOST ?? '127.0.0.1' };
}

export const ENV = Symbol('ENV');
/** D-60: the app's shared limiter (one per API instance). */
export const LIMITER = Symbol('LIMITER');
