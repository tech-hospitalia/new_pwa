import { createHash } from 'node:crypto';
import { EMPTY_BODY_SHA256, parseInternalKeys } from './internal-auth.js';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Env } from '../config/env.js';
import type { Database } from '../db/database.js';
import { auditDenial } from '../domains/audit/index.js';
import { cookieName, deriveCsrf, loadSession, safeEqualHex, sha256 } from '../domains/identity/index.js';
import { DenialSampler } from './denial-sampler.js';
import { sendError } from './errors.js';
import { resolveRequestHost } from './host.js';
import { log } from './log.js';

export function correlation(): RequestHandler {
  return (req, res, next) => {
    const started = Date.now();
    req.correlationId = randomUUID();
    res.setHeader('X-Correlation-Id', req.correlationId);
    res.on('finish', () =>
      log('info', 'http_request', {
        correlationId: req.correlationId,
        method: req.method,
        // Route pattern only — never the concrete URL (may contain identifiers) or query string.
        route: (req.route as { path?: string } | undefined)?.path ?? 'unmatched',
        status: res.statusCode,
        durationMs: Date.now() - started,
        tenantSlug: req.tenant?.slug,
      }),
    );
    next();
  };
}

/** Sensitive responses must not be cached by browsers or shared caches. */
export function noStore(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  };
}

/** Duo MR!1: unauthenticated host denials are sampled before the append-only audit table (bounded per host and in total). */
const hostDenials = new DenialSampler({ windowMs: 60_000, perWindow: 100, maxKeys: 10_000 });
const unresolvedSampler = new DenialSampler({ windowMs: 60_000, perWindow: 20, maxKeys: 1 });

async function auditHostDenial(db: Database, req: Request, purpose: string, host: string): Promise<void> {
  const s = hostDenials.take(`${purpose}|${host.slice(0, 100)}`);
  if (!s.record) return;
  await auditDenial(db, {
    tenantId: null,
    action: 'tenant.resolve',
    resourceType: 'host',
    resourceId: s.suppressed > 0 ? `suppressed:${s.suppressed}` : undefined,
    result: 'denied',
    purpose,
    correlationId: req.correlationId!,
  });
}

const sha256Hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Resolves the tenant from the verified domain table only. Unknown/pending hosts receive a generic 404. */
export function tenantResolution(env: Env, db: Database): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const now = Date.now();
      const keys = env.INTERNAL_PROXY_KEYS ? parseInternalKeys(env.INTERNAL_PROXY_KEYS) : undefined;
      // D-51 (8): with v2 keys configured, v1 is accepted only until INTERNAL_AUTH_V1_UNTIL; without keys it is the only scheme (local).
      const v1Allowed = !keys || (env.INTERNAL_AUTH_V1_UNTIL !== undefined && Date.parse(env.INTERNAL_AUTH_V1_UNTIL) > now);
      const secret = env.INTERNAL_PROXY_SECRET && v1Allowed ? env.INTERNAL_PROXY_SECRET : undefined;
      const rawBody = (req as { rawBody?: Buffer }).rawBody;
      const internal =
        keys || env.INTERNAL_PROXY_SECRET
          ? { secret, keys, method: req.method, path: req.originalUrl, now, bodySha256: rawBody?.length ? sha256Hex(rawBody) : EMPTY_BODY_SHA256 }
          : undefined;
      const host = resolveRequestHost(req.headers, req.socket.remoteAddress, env.TRUSTED_PROXY_IPS, Boolean((req.socket as { encrypted?: boolean }).encrypted), internal);
      if (!host.ok) {
        log('warn', 'host_rejected', { correlationId: req.correlationId, reason: host.reason });
        await auditHostDenial(db, req, host.reason, String(req.headers.host ?? ''));
        return sendError(req, res, 'BAD_REQUEST');
      }
      if (env.NODE_ENV === 'production' && host.proto !== 'https') return sendError(req, res, 'BAD_REQUEST');
      // D-51 (9): through the BFF without a resolvable client address, do not key on the BFF's own address (one load-balancer mistake
      // would put a whole tenant into one sign-in limit): leave it unresolved — throttled as its own group — and log it for alarms.
      if (host.viaProxy && !host.clientIp) {
        req.clientIp = undefined;
        const s = unresolvedSampler.take('client_ip_unresolved');
        if (s.record) log('warn', 'client_ip_unresolved', { correlationId: req.correlationId, ...(s.suppressed ? { reason: `suppressed:${s.suppressed}` } : {}) });
      } else req.clientIp = host.clientIp ?? req.socket.remoteAddress;
      const rows = await db.withoutTenant((tx) =>
        tx.query<{ tenant_id: string; tenant_status: 'provisioning' | 'active' | 'suspended'; surface: 'patient' | 'provider' | 'admin' }>(
          'SELECT tenant_id, tenant_status, surface FROM app.resolve_tenant_by_host($1)',
          [host.hostname],
        ),
      );
      const hit = rows.rows[0];
      if (!hit) {
        await auditHostDenial(db, req, 'unknown_host', host.hostname);
        return sendError(req, res, 'NOT_FOUND');
      }
      // D-51 (8): a v2 key belongs to one surface; the patient BFF's key cannot speak for the admin or provider host.
      if (host.keySurface && host.keySurface !== hit.surface) {
        log('warn', 'host_rejected', { correlationId: req.correlationId, reason: 'key_surface_mismatch' });
        await auditHostDenial(db, req, 'key_surface_mismatch', host.hostname);
        return sendError(req, res, 'BAD_REQUEST');
      }
      if (hit.tenant_status !== 'active') return sendError(req, res, 'TENANT_UNAVAILABLE');
      const slug = await db.withTenant({ tenantId: hit.tenant_id }, (tx) =>
        tx.query<{ slug: string }>('SELECT slug FROM app.tenants WHERE id = $1', [hit.tenant_id]),
      );
      const reqHostHeader = (host.viaProxy ? (req.headers['x-forwarded-host'] as string) : req.headers.host) ?? host.hostname;
      req.tenant = {
        id: hit.tenant_id,
        slug: slug.rows[0]!.slug,
        status: hit.tenant_status,
        hostname: host.hostname,
        origin: `${host.proto}://${reqHostHeader.toLowerCase()}`,
        surface: hit.surface,
      };
      // Each API area is served only on its own surface's verified host; elsewhere it does not exist.
      const required = requiredSurface(req.path);
      if (required && required !== hit.surface) return sendError(req, res, 'NOT_FOUND');
      next();
    })().catch(next);
  };
}

const SURFACE_PREFIXES: [string, 'patient' | 'provider' | 'admin'][] = [
  ['/api/v1/admin', 'admin'],
  ['/api/v1/provider/', 'provider'],
  ['/api/v1/services', 'patient'],
  ['/api/v1/providers', 'patient'],
  ['/api/v1/appointments', 'patient'],
  ['/api/v1/consents', 'patient'],
  ['/api/v1/notifications', 'patient'],
  ['/api/v1/patients', 'patient'],
];

/** Shared routes (auth, me, tenants/current) return undefined and are available on every surface. */
export function requiredSurface(path: string): 'patient' | 'provider' | 'admin' | undefined {
  return SURFACE_PREFIXES.find(([p]) => path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`) || path.startsWith(`${p}?`))?.[1];
}

/** Attaches req.actor when a valid session cookie for THIS tenant is present. Never errors for anonymous requests. */
export function sessionLoader(env: Env, db: Database): RequestHandler {
  const name = cookieName(!env.COOKIE_INSECURE_DEV);
  return (req, _res, next) => {
    void (async () => {
      const token = (req.cookies as Record<string, string> | undefined)?.[name];
      if (!req.tenant || !token || token.length > 128) return next();
      const s = await db.withTenant({ tenantId: req.tenant.id }, (tx) => loadSession(tx, req.tenant!.id, req.tenant!.surface, token));
      if (s) {
        req.actor = { userId: s.userId, sessionId: s.sessionId, roles: s.roles, authenticatedAt: s.authenticatedAt };
        req.csrfHash = s.csrfHash;
        req.csrfToken = deriveCsrf(env.SESSION_SECRET, token);
      }
      next();
    })().catch(next);
  };
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF for cookie-authenticated unsafe requests: Origin (when sent) must equal the tenant origin, and the
 * X-CSRF-Token header must match the session's token. Webhooks (Phase 3) are mounted outside this guard.
 */
export function csrf(): RequestHandler {
  return (req, res, next) => {
    if (!UNSAFE.has(req.method) || !req.actor) return next();
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== req.tenant?.origin) return sendError(req, res, 'CSRF_FAILED');
    const header = req.headers['x-csrf-token'];
    const expected = req.csrfHash;
    if (typeof header !== 'string' || !expected || !safeEqualHex(sha256(header), expected)) return sendError(req, res, 'CSRF_FAILED');
    next();
  };
}
