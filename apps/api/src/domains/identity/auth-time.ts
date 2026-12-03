import { ApiError } from '../../http/errors.js';

/**
 * V-02: how old the IdP's authentication may be when the code comes back. Every sign-in sends `prompt=login` and `max_age=0`, so the IdP
 * must authenticate the person anew and report `auth_time`; anything older than ~2 minutes (ADR-0013 §3) means it reused an earlier login.
 */
export const AUTH_TIME_MAX_AGE_MS = 2 * 60_000;
const CLOCK_SKEW_MS = 60_000;

/**
 * The moment of authentication from the ID token's `auth_time` (seconds), or null when the IdP did not report one (the session's
 * start is then used, as before). Stale, future or malformed values are refused.
 */
export function authenticatedAtFrom(claims: { auth_time?: unknown }, nowMs = Date.now()): Date | null {
  if (claims.auth_time === undefined) return null;
  if (typeof claims.auth_time !== 'number' || !Number.isFinite(claims.auth_time)) throw new ApiError('UNAUTHENTICATED');
  const at = claims.auth_time * 1000;
  if (at > nowMs + CLOCK_SKEW_MS || nowMs - at > AUTH_TIME_MAX_AGE_MS) throw new ApiError('UNAUTHENTICATED');
  return new Date(at);
}
