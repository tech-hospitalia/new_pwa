/**
 * D-51 (6), ADR-0014 (E-3): a web app refuses to start in production unless the BFF→API link is configured safely — https to the API
 * (plain http only to a loopback address, which never crosses a network), a signing secret of at least 32 characters, and the number of
 * trusted proxies in front of it. Fail closed (CLAUDE.md §10). Outside production nothing is required.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { assertBffConfig, bffConfigProblems } = await import('./config.js');

const GOOD = {
  NODE_ENV: 'production',
  API_INTERNAL_URL: 'https://api.hospitalia.internal:4000',
  INTERNAL_PROXY_SECRET: 'x'.repeat(32),
  TRUSTED_INGRESS_HOPS: '2',
  INTERNAL_PROXY_KEY_ID: 'k-patient-2026-12',
};

describe('D-51 (6) BFF start-up configuration', () => {
  it('accepts a safe production configuration, and loopback http (local stack, sidecar)', () => {
    expect(bffConfigProblems(GOOD)).toEqual([]);
    expect(bffConfigProblems({ ...GOOD, API_INTERNAL_URL: 'http://127.0.0.1:4000' })).toEqual([]);
    expect(bffConfigProblems({ ...GOOD, API_INTERNAL_URL: 'http://[::1]:4000' })).toEqual([]);
  });

  it('refuses plain http to a network address, a missing or malformed API URL', () => {
    expect(bffConfigProblems({ ...GOOD, API_INTERNAL_URL: 'http://api.hospitalia.internal:4000' })).toEqual(['API_INTERNAL_URL']);
    expect(bffConfigProblems({ ...GOOD, API_INTERNAL_URL: undefined })).toEqual(['API_INTERNAL_URL']);
    expect(bffConfigProblems({ ...GOOD, API_INTERNAL_URL: 'not a url' })).toEqual(['API_INTERNAL_URL']);
    expect(bffConfigProblems({ ...GOOD, API_INTERNAL_URL: 'http://localhost.evil.example:4000' })).toEqual(['API_INTERNAL_URL']);
  });

  it('refuses a missing or short signing secret and a missing or invalid proxy count', () => {
    expect(bffConfigProblems({ ...GOOD, INTERNAL_PROXY_SECRET: 'x'.repeat(31) })).toEqual(['INTERNAL_PROXY_SECRET']);
    expect(bffConfigProblems({ ...GOOD, INTERNAL_PROXY_SECRET: undefined })).toEqual(['INTERNAL_PROXY_SECRET']);
    expect(bffConfigProblems({ ...GOOD, TRUSTED_INGRESS_HOPS: undefined })).toEqual(['TRUSTED_INGRESS_HOPS']);
    expect(bffConfigProblems({ ...GOOD, TRUSTED_INGRESS_HOPS: '0' })).toEqual(['TRUSTED_INGRESS_HOPS']);
  });

  it('D-51 (8): requires the v2 key id (a short identifier) in production', () => {
    expect(bffConfigProblems({ ...GOOD, INTERNAL_PROXY_KEY_ID: undefined })).toEqual(['INTERNAL_PROXY_KEY_ID']);
    expect(bffConfigProblems({ ...GOOD, INTERNAL_PROXY_KEY_ID: 'has spaces' })).toEqual(['INTERNAL_PROXY_KEY_ID']);
  });

  it('requires nothing outside production', () => {
    expect(bffConfigProblems({ NODE_ENV: 'development' })).toEqual([]);
  });

  it('assertBffConfig throws naming only the variables, never their values', () => {
    expect(() => assertBffConfig({ ...GOOD, INTERNAL_PROXY_SECRET: 'short-secret-value' })).toThrow(/INTERNAL_PROXY_SECRET/);
    expect(() => assertBffConfig({ ...GOOD, INTERNAL_PROXY_SECRET: 'short-secret-value' })).not.toThrow(/short-secret-value/);
  });

  it.each(['patient-web', 'provider-web', 'admin-web'])('%s checks its configuration at start-up (instrumentation)', (app) => {
    const src = readFileSync(new URL(`../../../apps/${app}/src/instrumentation.ts`, import.meta.url), 'utf8');
    expect(src).toMatch(/assertBffConfig\(process\.env\)/);
  });
});
