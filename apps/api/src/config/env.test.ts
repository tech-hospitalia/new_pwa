import { describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgres://hl_app:x@db:5432/hl',
  AUTH_ISSUER: 'https://idp.example.test',
  AUTH_CLIENT_ID: 'c',
  AUTH_CLIENT_SECRET: 's'.repeat(32),
  SESSION_SECRET: 'k'.repeat(48),
};

const prod = { ...base, NODE_ENV: 'production', INTERNAL_PROXY_KEYS: `k-pat-1=patient:${'p'.repeat(40)},k-adm-1=admin:${'a'.repeat(40)}`, API_HOST: '0.0.0.0' };

describe('loadEnv (fail closed)', () => {
  it('accepts a valid production config', () => {
    expect(loadEnv(prod).COOKIE_INSECURE_DEV).toBe(false);
  });
  it('rejects insecure cookies, http issuer and privileged DB roles in production', () => {
    expect(() => loadEnv({ ...prod, COOKIE_INSECURE_DEV: 'true' })).toThrow(/COOKIE_INSECURE_DEV/);
    expect(() => loadEnv({ ...prod, AUTH_ISSUER: 'http://idp.example.test' })).toThrow(/AUTH_ISSUER/);
    expect(() => loadEnv({ ...prod, DATABASE_URL: 'postgres://hl_migrator:x@db/hl' })).toThrow(/DATABASE_URL/);
  });
  it('Duo MR!1: production DB roles are checked on the parsed username, not by pattern', () => {
    const db = (u: string) => () => loadEnv({ ...prod, DATABASE_URL: u });
    expect(db('postgres://postgres:secret@db:5432/hl')).toThrow(/DATABASE_URL/); // superuser with a password
    expect(db('postgres://%70ostgres:secret@db/hl')).toThrow(/DATABASE_URL/); // percent-encoded name
    expect(db('postgres://hl_app:x@db/hl?user=postgres')).toThrow(/DATABASE_URL/); // query-string override
    expect(db('not a url')).toThrow(/DATABASE_URL/);
    expect(loadEnv({ ...prod, DATABASE_URL: 'postgres://hl_app:has-hl_migrator-in-password@db/hl' }).DATABASE_URL).toContain('hl_app'); // no false positive
    const worker = (u: string) => () => loadEnv({ ...prod, WORKER_DATABASE_URL: u });
    expect(worker('postgres://postgres:p@db/hl#//hl_worker:')).toThrow(/WORKER_DATABASE_URL/);
    expect(loadEnv({ ...prod, WORKER_DATABASE_URL: 'postgres://hl_worker:p@db/hl' }).WORKER_DATABASE_URL).toContain('hl_worker');
  });
  it('ADR-0014 (E-2): the bind address is loopback by default and must be set explicitly in production', () => {
    expect(loadEnv(base).API_HOST).toBe('127.0.0.1');
    expect(loadEnv(prod).API_HOST).toBe('0.0.0.0');
    expect(() => loadEnv({ ...prod, API_HOST: undefined })).toThrow(/API_HOST/);
    expect(() => loadEnv({ ...prod, API_HOST: 'not a host!' })).toThrow(/API_HOST/);
  });
  it('R-14 / D-51 (8): production requires the v2 signing keys; malformed keys fail without echoing them', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', API_HOST: '0.0.0.0' })).toThrow(/INTERNAL_PROXY_KEYS/);
    expect(() => loadEnv({ ...prod, INTERNAL_PROXY_KEYS: 'k1=patient:too-short-secret' })).toThrow(/INTERNAL_PROXY_KEYS/);
    expect(() => loadEnv({ ...prod, INTERNAL_PROXY_KEYS: 'k1=patient:too-short-secret' })).not.toThrow(/too-short-secret/);
  });
  it('D-51 (8): the v1 secret is allowed in production only during the time-boxed transition', () => {
    expect(() => loadEnv({ ...prod, INTERNAL_PROXY_SECRET: 'i'.repeat(40) })).toThrow(/INTERNAL_AUTH_V1_UNTIL/);
    expect(loadEnv({ ...prod, INTERNAL_PROXY_SECRET: 'i'.repeat(40), INTERNAL_AUTH_V1_UNTIL: '2027-01-31T00:00:00Z' }).INTERNAL_AUTH_V1_UNTIL).toBe('2027-01-31T00:00:00Z'); // within 90 days of 2026-12-02
    expect(() => loadEnv({ ...prod, INTERNAL_PROXY_SECRET: 'short', INTERNAL_AUTH_V1_UNTIL: '2027-01-31T00:00:00Z' })).toThrow(/INTERNAL_PROXY_SECRET/);
    expect(() => loadEnv({ ...prod, INTERNAL_AUTH_V1_UNTIL: 'next month' })).toThrow(/INTERNAL_AUTH_V1_UNTIL/);
  });
  it('D-51 (8) amendment: the v1 transition cannot be set to end more than 90 days from start-up (a dateless or distant end becomes permanent)', () => {
    const inDays = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();
    expect(loadEnv({ ...prod, INTERNAL_PROXY_SECRET: 'i'.repeat(40), INTERNAL_AUTH_V1_UNTIL: inDays(89) }).INTERNAL_AUTH_V1_UNTIL).toBeDefined();
    expect(() => loadEnv({ ...prod, INTERNAL_PROXY_SECRET: 'i'.repeat(40), INTERNAL_AUTH_V1_UNTIL: inDays(91) })).toThrow(/INTERNAL_AUTH_V1_UNTIL/);
    expect(() => loadEnv({ ...base, INTERNAL_AUTH_V1_UNTIL: inDays(365) })).toThrow(/INTERNAL_AUTH_V1_UNTIL/);
  });
  it('D-60: shared rate limiting needs a store and a hash secret; production requires TLS to the store', () => {
    const shared = { RATE_LIMIT_MODE: 'enforce', RATE_LIMIT_STORE_URL: 'rediss://limits.internal:6379', RATE_LIMIT_HASH_SECRET: 'h'.repeat(40) };
    expect(loadEnv({ ...base }).RATE_LIMIT_MODE).toBe('memory');
    expect(loadEnv({ ...prod, ...shared }).RATE_LIMIT_TIMEOUT_MS).toBe(8);
    expect(() => loadEnv({ ...base, RATE_LIMIT_MODE: 'enforce' })).toThrow(/RATE_LIMIT_STORE_URL/);
    expect(() => loadEnv({ ...base, ...shared, RATE_LIMIT_HASH_SECRET: undefined })).toThrow(/RATE_LIMIT_HASH_SECRET/);
    expect(() => loadEnv({ ...prod, ...shared, RATE_LIMIT_STORE_URL: 'redis://limits.internal:6379' })).toThrow(/RATE_LIMIT_STORE_URL/);
    expect(() => loadEnv({ ...base, ...shared, RATE_LIMIT_STORE_URL: 'http://limits.internal' })).toThrow(/RATE_LIMIT_STORE_URL/);
  });
  it('D-60 R15: in production the store timeout is a hard single-digit millisecond budget (a slow store must never slow sign-in)', () => {
    const shared = { RATE_LIMIT_MODE: 'enforce', RATE_LIMIT_STORE_URL: 'rediss://limits.internal:6379', RATE_LIMIT_HASH_SECRET: 'h'.repeat(40) };
    expect(loadEnv({ ...prod, ...shared, RATE_LIMIT_TIMEOUT_MS: '9' }).RATE_LIMIT_TIMEOUT_MS).toBe(9);
    expect(() => loadEnv({ ...prod, ...shared, RATE_LIMIT_TIMEOUT_MS: '10' })).toThrow(/RATE_LIMIT_TIMEOUT_MS/);
    expect(loadEnv({ ...base, ...shared, RATE_LIMIT_TIMEOUT_MS: '50' }).RATE_LIMIT_TIMEOUT_MS).toBe(50); // tests and local only
  });
  it('never echoes secret values in errors', () => {
    try {
      loadEnv({ ...base, SESSION_SECRET: 'short-secret-value' });
      throw new Error('expected failure');
    } catch (e) {
      expect((e as Error).message).toContain('SESSION_SECRET');
      expect((e as Error).message).not.toContain('short-secret-value');
    }
  });
});

describe('ADR-0015 slice 2: configurable rate-limit values', () => {
  it('parses limit/seconds into a limit and a window in milliseconds; unset names stay undefined (defaults apply)', () => {
    const e = loadEnv({ ...base, RATE_LIMIT_LOGIN: '300/60', RATE_LIMIT_ACCOUNT_SIGNIN: '10/900' });
    expect(e.RATE_LIMIT_LOGIN).toEqual({ limit: 300, windowMs: 60_000 });
    expect(e.RATE_LIMIT_ACCOUNT_SIGNIN).toEqual({ limit: 10, windowMs: 900_000 });
    expect(e.RATE_LIMIT_CALLBACK).toBeUndefined();
    expect(e.RATE_LIMIT_ACCOUNT_LOCK_MINUTES).toBe(30);
  });

  it('refuses malformed, zero or unbounded values at start-up (fail closed), naming only the key', () => {
    for (const bad of ['20', '20/0', '0/60', '-1/60', '20/60s', '1e3/60', '1234567/60', ' 20/60']) {
      expect(() => loadEnv({ ...base, RATE_LIMIT_LOGIN: bad }), bad).toThrow(/RATE_LIMIT_LOGIN: must be limit\/seconds/);
    }
    expect(() => loadEnv({ ...base, RATE_LIMIT_ACCOUNT_LOCK_MINUTES: '-1' })).toThrow(/RATE_LIMIT_ACCOUNT_LOCK_MINUTES/);
    expect(() => loadEnv({ ...base, RATE_LIMIT_ACCOUNT_LOCK_MINUTES: '10081' })).toThrow(/RATE_LIMIT_ACCOUNT_LOCK_MINUTES/);
  });
});
