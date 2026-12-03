import { Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { auditDenial, auditTx } from '../audit/index.js';
import { ENV, LIMITER, type Env } from '../../config/env.js';
import { Database } from '../../db/database.js';
import { ApiError } from '../../http/errors.js';
import { log } from '../../http/log.js';
import type { SharedLimiter } from '../../http/rate-limit.js';
import { requireActor, requireTenant } from './guards.js';
import { OidcService } from './oidc.js';
import { authenticatedAtFrom } from './auth-time.js';
import { cookieName, createSession, retirePresentedSession, revokeSession, safeEqualHex, sha256, SESSION_LIMITS } from './sessions.js';

const AUTH_REQUEST_TTL_MS = 10 * 60 * 1000;
/**
 * ADR-0013 (E-1): the sign-in `state` is also kept in a short-lived host-only cookie, so the callback completes only in the browser that
 * started the sign-in (RFC 6749 §10.12; blocks login CSRF, where a victim is signed in to an attacker's account).
 */
export const oidcCookieName = (secure: boolean) => (secure ? '__Host-hl_oidc' : 'hl_oidc');

/** Only same-site relative paths; blocks open redirects such as //evil.test or /\evil.test. */
export function safeReturnTo(v: unknown): string {
  if (typeof v !== 'string' || v.length > 200) return '/';
  return /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]*$/.test(v) ? v : '/';
}

@Controller('api/v1/auth')
export class AuthController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(Database) private readonly db: Database,
    @Inject(OidcService) private readonly oidc: OidcService,
    @Inject(LIMITER) private readonly limiter: SharedLimiter,
  ) {}

  private cookieOpts() {
    const secure = !this.env.COOKIE_INSECURE_DEV;
    return { name: cookieName(secure), opts: { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' } };
  }

  @Get('login')
  async login(@Req() req: Request, @Res() res: Response, @Query('returnTo') returnTo?: string): Promise<void> {
    const tenant = requireTenant(req);
    if (!(await this.limiter.allow('login', tenant.id, { kind: 'ip', value: req.clientIp }))) throw new ApiError('RATE_LIMITED');
    // ADR-0015 slice 2: every sign-in start on this tenant, whatever the address.
    if (!(await this.limiter.allow('signin_tenant', tenant.id, { kind: 'tenant' }))) throw new ApiError('RATE_LIMITED');
    const redirectUri = `${tenant.origin}/api/v1/auth/callback`;
    const a = await this.oidc.authorizationUrl(redirectUri);
    await this.db.withTenant({ tenantId: tenant.id }, (tx) =>
      tx.query(
        `INSERT INTO app.auth_requests (tenant_id, state_hash, nonce, code_verifier, redirect_uri, return_to, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [tenant.id, sha256(a.state), a.nonce, a.codeVerifier, redirectUri, safeReturnTo(returnTo), new Date(Date.now() + AUTH_REQUEST_TTL_MS)],
      ),
    );
    const { opts } = this.cookieOpts();
    res.cookie(oidcCookieName(opts.secure), a.state, { ...opts, maxAge: AUTH_REQUEST_TTL_MS });
    res.redirect(302, a.url.href);
  }

  @Get('callback')
  async callback(@Req() req: Request, @Res() res: Response, @Query('state') state?: string): Promise<void> {
    const tenant = requireTenant(req);
    if (!(await this.limiter.allow('callback', tenant.id, { kind: 'ip', value: req.clientIp }))) throw new ApiError('RATE_LIMITED');
    if (typeof state !== 'string' || state.length > 200) throw new ApiError('BAD_REQUEST');
    const { opts: oidcOpts } = this.cookieOpts();
    const binder = (req.cookies as Record<string, string> | undefined)?.[oidcCookieName(oidcOpts.secure)];
    // Checked before the pending sign-in is consumed, so a forged callback cannot burn the real user's sign-in either.
    if (typeof binder !== 'string' || !safeEqualHex(sha256(binder), sha256(state))) {
      await auditDenial(this.db, { tenantId: tenant.id, action: 'auth.callback', resourceType: 'auth_request', result: 'denied', purpose: 'state_not_bound', correlationId: req.correlationId! });
      throw new ApiError('UNAUTHENTICATED');
    }
    res.clearCookie(oidcCookieName(oidcOpts.secure), oidcOpts);

    // Single-use: consume atomically under this tenant's RLS context. A state minted on another tenant is invisible.
    const ar = await this.db.withTenant({ tenantId: tenant.id }, async (tx) => {
      const r = await tx.query<{ nonce: string; code_verifier: string; redirect_uri: string; return_to: string }>(
        `UPDATE app.auth_requests SET consumed_at = now()
         WHERE state_hash = $1 AND consumed_at IS NULL AND expires_at > now()
         RETURNING nonce, code_verifier, redirect_uri, return_to`,
        [sha256(state)],
      );
      return r.rows[0];
    });
    if (!ar) {
      await auditDenial(this.db, { tenantId: tenant.id, action: 'auth.callback', resourceType: 'auth_request', result: 'denied', purpose: 'invalid_state', correlationId: req.correlationId! });
      throw new ApiError('UNAUTHENTICATED');
    }

    const current = new URL(ar.redirect_uri);
    current.search = new URLSearchParams(req.query as Record<string, string>).toString();
    let identity: { issuer: string; subject: string; authTime: unknown };
    try {
      identity = await this.oidc.exchange(current, { codeVerifier: ar.code_verifier, state, nonce: ar.nonce });
    } catch (e) {
      if (e instanceof ApiError) throw e;
      log('warn', 'oidc_exchange_failed', { correlationId: req.correlationId, name: (e as Error).name });
      await auditDenial(this.db, { tenantId: tenant.id, action: 'auth.callback', resourceType: 'auth_request', result: 'denied', purpose: 'exchange_failed', correlationId: req.correlationId! });
      throw new ApiError('UNAUTHENTICATED');
    }
    if (identity.issuer !== this.env.AUTH_ISSUER) throw new ApiError('UNAUTHENTICATED');
    // V-02: the IdP's own authentication time; stale or malformed means it did not authenticate the person anew.
    let authenticatedAt: Date | null;
    try {
      authenticatedAt = authenticatedAtFrom({ auth_time: identity.authTime });
    } catch (e) {
      await auditDenial(this.db, { tenantId: tenant.id, action: 'auth.callback', resourceType: 'auth_request', result: 'denied', purpose: 'auth_time_stale', correlationId: req.correlationId! });
      throw e;
    }

    // The internal user id for this identity, and whether the account is locked on this tenant (ADR-0015 slice 2).
    const { userId, locked } = await this.db.withTenant({ tenantId: tenant.id }, async (tx) => {
      const u = await tx.query<{ id: string; locked: boolean }>(
        'SELECT u.id, app.account_lock_active(u.id) AS locked FROM app.upsert_user_identity($1, $2) AS u(id)',
        [identity.issuer, identity.subject],
      );
      return { userId: u.rows[0]!.id, locked: u.rows[0]!.locked };
    });
    if (locked) {
      await auditDenial(this.db, { tenantId: tenant.id, actorUserId: userId, action: 'auth.callback', resourceType: 'session', result: 'denied', purpose: 'account_locked', correlationId: req.correlationId! });
      throw new ApiError('ACCOUNT_LOCKED');
    }
    // Completed IdP sign-ins per account (password and code failures are counted by the IdP). Over the limit: lock, durably and audited.
    if (!(await this.limiter.allow('account_signin', tenant.id, { kind: 'user', value: userId }))) {
      await this.db.withTenant({ tenantId: tenant.id }, async (tx) => {
        await tx.query('SELECT app.lock_account($1, $2)', [userId, this.env.RATE_LIMIT_ACCOUNT_LOCK_MINUTES]);
        await auditTx(tx, { tenantId: tenant.id, actorUserId: userId, action: 'auth.account_locked', resourceType: 'account', resourceId: userId, purpose: 'sign_in_rate', result: 'allowed', correlationId: req.correlationId! });
      });
      log('warn', 'account_locked', { correlationId: req.correlationId, tenantSlug: tenant.slug, reason: 'sign_in_rate' });
      throw new ApiError('ACCOUNT_LOCKED');
    }

    const session = await this.db.withTenant({ tenantId: tenant.id }, async (tx) => {
      // D-50: retire the session this browser still holds on this tenant and surface (session rotation).
      await retirePresentedSession(tx, tenant.id, tenant.surface, (req.cookies as Record<string, string> | undefined)?.[this.cookieOpts().name]);
      const s = await createSession(tx, tenant.id, userId, this.env.SESSION_SECRET, tenant.surface, authenticatedAt);
      // First sign-in on this tenant: self-enrol as patient only (RLS forbids any other self-assigned role).
      await tx.query(
        `INSERT INTO app.memberships (tenant_id, user_id, role)
         SELECT $1, $2, 'patient' WHERE NOT EXISTS (SELECT 1 FROM app.memberships WHERE user_id = $2)`,
        [tenant.id, userId],
      );
      await auditTx(tx, { tenantId: tenant.id, actorUserId: userId, action: 'auth.sign_in', resourceType: 'session', resourceId: s.sessionId, result: 'allowed', correlationId: req.correlationId! });
      return s;
    });

    const { name, opts } = this.cookieOpts();
    res.cookie(name, session.token, { ...opts, maxAge: SESSION_LIMITS[tenant.surface].absoluteMs });
    res.redirect(302, `${tenant.origin}${ar.return_to}`);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const tenant = requireTenant(req);
    const { name, opts } = this.cookieOpts();
    if (req.actor) {
      const actor = requireActor(req);
      await this.db.withTenant({ tenantId: tenant.id, userId: actor.userId }, async (tx) => {
        await revokeSession(tx, actor.sessionId);
        await auditTx(tx, { tenantId: tenant.id, actorUserId: actor.userId, action: 'auth.sign_out', resourceType: 'session', resourceId: actor.sessionId, result: 'allowed', correlationId: req.correlationId! });
      });
    }
    res.clearCookie(name, opts);
    // AT15: instruct the browser to drop cached responses and storage for this tenant origin.
    // ADR-0013 (E-10): not "cookies" — that clears cookies for the whole registrable domain (a hospital's sibling hosts and this tenant's
    // provider/admin hosts). The session cookie is cleared explicitly above.
    res.setHeader('Clear-Site-Data', '"cache", "storage"');
  }
}
