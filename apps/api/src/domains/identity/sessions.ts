import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isRole, SESSION_LIMITS, type Role, type Surface } from '@hl/domain';
import { Database, type Tx } from '../../db/database.js';

export { SESSION_LIMITS, type Surface };

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

export function cookieName(secure: boolean): string {
  // __Host- requires Secure, Path=/ and no Domain: binds the cookie to exactly one tenant host.
  return secure ? '__Host-hl_sid' : 'hl_sid';
}

export function deriveCsrf(secret: string, token: string): string {
  return createHmac('sha256', secret).update(`csrf:${token}`).digest('base64url');
}

export async function createSession(tx: Tx, tenantId: string, userId: string, secret: string, surface: Surface, authenticatedAt: Date | null = null) {
  const token = randomBytes(32).toString('base64url');
  const csrf = deriveCsrf(secret, token);
  const expiresAt = new Date(Date.now() + SESSION_LIMITS[surface].absoluteMs);
  await Database.setUser(tx, userId);
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO app.sessions (tenant_id, user_id, token_hash, csrf_token_hash, expires_at, surface, authenticated_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [tenantId, userId, sha256(token), sha256(csrf), expiresAt, surface, authenticatedAt],
  );
  return { token, csrf, sessionId: rows[0]!.id, expiresAt };
}

export interface LoadedSession {
  sessionId: string;
  userId: string;
  roles: Role[];
  csrfHash: string;
  authenticatedAt: Date;
}

/**
 * Looks up a session under the tenant's RLS context: a cookie minted on tenant A cannot match on tenant B because
 * the row is invisible there. Enforces idle and absolute expiry and revocation.
 */
export async function loadSession(tx: Tx, tenantId: string, surface: Surface, token: string): Promise<LoadedSession | null> {
  const { rows } = await tx.query<{ id: string; user_id: string; csrf_token_hash: string; last_seen_at: Date; created_at: Date; authenticated_at: Date | null }>(
    `SELECT id, user_id, csrf_token_hash, last_seen_at, created_at, authenticated_at FROM app.sessions
     WHERE token_hash = $1 AND tenant_id = $2 AND surface = $3::app.app_surface AND revoked_at IS NULL AND expires_at > now()`,
    [sha256(token), tenantId, surface],
  );
  const s = rows[0];
  if (!s) return null;
  if (Date.now() - s.last_seen_at.getTime() > SESSION_LIMITS[surface].idleMs) return null;
  await Database.setUser(tx, s.user_id);
  const m = await tx.query<{ role: string }>(
    `SELECT role FROM app.memberships WHERE user_id = $1 AND tenant_id = $2 AND status = 'active'`,
    [s.user_id, tenantId],
  );
  // Throttle last_seen writes to once a minute.
  if (Date.now() - s.last_seen_at.getTime() > 60_000) {
    await tx.query(`UPDATE app.sessions SET last_seen_at = now() WHERE id = $1`, [s.id]);
  }
  return { sessionId: s.id, userId: s.user_id, roles: m.rows.map((r) => r.role).filter(isRole), csrfHash: s.csrf_token_hash, authenticatedAt: s.authenticated_at ?? s.created_at };
}

export async function revokeSession(tx: Tx, sessionId: string): Promise<void> {
  await tx.query(`UPDATE app.sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL`, [sessionId]);
}

/**
 * D-50: when a browser signs in again, the session it still presents is retired — whoever it belonged to (shared workstation) — on this
 * tenant and surface only. Runs in the caller's tenant transaction.
 */
export async function retirePresentedSession(tx: Tx, tenantId: string, surface: Surface, token: string | undefined): Promise<void> {
  if (!token) return;
  void tenantId; // the tenant context is the caller's transaction (withTenant); the definer refuses without it
  await tx.query(`SELECT app.retire_presented_session($1, $2::app.app_surface)`, [sha256(token), surface]);
}
