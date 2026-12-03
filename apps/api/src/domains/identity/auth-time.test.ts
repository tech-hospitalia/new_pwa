import { describe, expect, it } from 'vitest';
import { authenticatedAtFrom, AUTH_TIME_MAX_AGE_MS } from './auth-time.js';
import { ApiError } from '../../http/errors.js';

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const secs = (ms: number) => Math.floor(ms / 1000);

describe('V-02: the ID token auth_time is the moment of authentication', () => {
  it('a fresh auth_time is accepted and becomes the authentication time', () => {
    expect(authenticatedAtFrom({ auth_time: secs(NOW - 30_000) }, NOW)?.toISOString()).toBe(new Date(secs(NOW - 30_000) * 1000).toISOString());
  });

  it('an auth_time older than the allowed age means the IdP reused an earlier login: refused', () => {
    expect(() => authenticatedAtFrom({ auth_time: secs(NOW - AUTH_TIME_MAX_AGE_MS - 1000) }, NOW)).toThrow(ApiError);
  });

  it('an auth_time in the future (beyond a minute of clock skew) is refused', () => {
    expect(() => authenticatedAtFrom({ auth_time: secs(NOW + 2 * 60_000) }, NOW)).toThrow(ApiError);
    expect(authenticatedAtFrom({ auth_time: secs(NOW + 30_000) }, NOW)).not.toBeNull();
  });

  it('a malformed auth_time is refused; a missing one yields null (the IdP did not report it — session start is used)', () => {
    expect(() => authenticatedAtFrom({ auth_time: 'yesterday' }, NOW)).toThrow(ApiError);
    expect(authenticatedAtFrom({}, NOW)).toBeNull();
  });

  it('the allowed age is ADR-0013 section 3 (~2 minutes), not the 10-minute step-up window', () => {
    expect(AUTH_TIME_MAX_AGE_MS).toBe(2 * 60_000);
  });
});
