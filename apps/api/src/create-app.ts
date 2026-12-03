import 'reflect-metadata';
import './http/context.js';
import { randomBytes } from 'node:crypto';
import { Global, Inject, Injectable, Module, type INestApplication, type OnModuleDestroy } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { DOMAIN_MODULES } from './domains/index.js';
import { OidcService } from './domains/identity/index.js';
import { HEALTH_PATHS } from './domains/platform/index.js';
import { DNS_TXT, systemDnsTxt, type DnsTxt } from './domains/tenants/index.js';
import { KEEP_ALIVE_TIMEOUT_MS } from './lifecycle.js';
import { ENV, LIMITER, type Env } from './config/env.js';
import { LIMITS, SharedLimiter, type LimitName } from './http/rate-limit.js';
import { Database } from './db/database.js';
import { ErrorFilter, sendError } from './http/errors.js';
import { isCanonicalApiPath, SurfaceGuard } from './http/surface.js';
import { correlation, csrf, noStore, sessionLoader, tenantResolution } from './http/middleware.js';

export interface AppOptions {
  /** Test seam for domain verification: replaces DNS TXT lookups (never used at runtime). */
  dnsTxt?: DnsTxt;
  /** Test seam for the IdP: replaces discovery, the authorization URL and the code exchange (never used at runtime). */
  oidc?: Pick<OidcService, 'authorizationUrl' | 'exchange'>;
}

/** ADR-0015 slice 2: limit values from configuration (`RATE_LIMIT_<NAME>`); unset names keep their defaults. */
export function limitOverrides(env: Env): Partial<Record<LimitName, { limit: number; windowMs: number }>> {
  const out: Partial<Record<LimitName, { limit: number; windowMs: number }>> = {};
  for (const name of Object.keys(LIMITS) as LimitName[]) {
    const v = env[`RATE_LIMIT_${name.toUpperCase()}` as keyof Env] as { limit: number; windowMs: number } | undefined;
    if (v) out[name] = v;
  }
  return out;
}

/** D-60: closes the app's limiter connection when the app shuts down. */
@Injectable()
class LimiterLifecycle implements OnModuleDestroy {
  constructor(@Inject(LIMITER) private readonly limiter: SharedLimiter) {}
  async onModuleDestroy(): Promise<void> {
    await this.limiter.close();
  }
}

export async function createApp(env: Env, db: Database = new Database(env.DATABASE_URL), opts: AppOptions = {}): Promise<INestApplication> {
  // D-60 / ADR-0015: one limiter per API instance; limits are shared across instances through the Valkey-compatible store.
  const limiter = new SharedLimiter({
    url: env.RATE_LIMIT_STORE_URL,
    mode: env.RATE_LIMIT_MODE,
    // In memory mode nothing leaves the process; a per-process secret is enough.
    hash: { secret: env.RATE_LIMIT_HASH_SECRET ?? randomBytes(32).toString('hex'), keyId: env.RATE_LIMIT_HASH_KEY_ID },
    timeoutMs: env.RATE_LIMIT_TIMEOUT_MS,
    overrides: limitOverrides(env),
  });
  // Shared infrastructure, provided once for every domain module.
  @Global()
  @Module({
    exports: [ENV, Database, OidcService, DNS_TXT, LIMITER],
    providers: [
      { provide: ENV, useValue: env },
      { provide: LIMITER, useValue: limiter },
      LimiterLifecycle,
      { provide: Database, useValue: db },
      { provide: OidcService, useValue: opts.oidc ?? new OidcService(env) },
      { provide: DNS_TXT, useValue: opts.dnsTxt ?? systemDnsTxt },
    ],
  })
  class CoreModule {}

  @Module({ imports: [CoreModule, ...DOMAIN_MODULES] })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn'],
    bodyParser: false,
    // D-51 (8): keep the exact bytes the JSON parser read, so the BFF's signature is checked against the body as received.
    rawBody: true,
  });
  app.disable('x-powered-by');
  const server = app.getHttpServer() as import('node:http').Server;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
  server.headersTimeout = KEEP_ALIVE_TIMEOUT_MS + 1_000;
  app.set('trust proxy', false); // host/proto handled explicitly in http/host.ts
  app.useBodyParser('json', { limit: '64kb' });
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-origin' },
    }),
  );
  app.use(correlation());
  // Reject non-canonical API paths before anything else (case/slash variants must not reach routing).
  app.use((req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    isCanonicalApiPath(req.path) ? next() : sendError(req, res, 'NOT_FOUND'),
  );
  app.use(noStore());
  app.use(cookieParser());
  // Health checks are the only tenant-less routes.
  const tenantMw = tenantResolution(env, db);
  app.use((req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    HEALTH_PATHS.has(req.path) ? next() : tenantMw(req, res, next),
  );
  app.use(sessionLoader(env, db));
  app.use(csrf());
  app.useGlobalFilters(new ErrorFilter());
  app.useGlobalGuards(new SurfaceGuard());
  // CORS intentionally not enabled: the API is only reached same-origin through each tenant's web BFF.
  return app;
}
