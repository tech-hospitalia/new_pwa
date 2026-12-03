import { describe, expect, it } from 'vitest';
import { loadEnv } from '../config/env.js';
import { resolveRequestHost } from './host.js';
import { trustedPeers } from './trusted-peers.js';

describe('TRUSTED_PROXY_IPS: exact addresses and CIDR ranges (AWS: ECS task subnets, decision D-14)', () => {
  it('matches exact addresses and ranges, IPv4 and IPv6, including IPv4-mapped IPv6 peers', () => {
    const t = trustedPeers(['127.0.0.1', '10.0.0.0/16', '2001:db8:aa::/48']);
    expect(t('127.0.0.1')).toBe(true);
    expect(t('::ffff:127.0.0.1')).toBe(true);
    expect(t('10.0.200.9')).toBe(true);
    expect(t('::ffff:10.0.200.9')).toBe(true);
    expect(t('2001:db8:aa:1::5')).toBe(true);
    expect(t('10.1.0.1')).toBe(false);
    expect(t('2001:db8:ab::1')).toBe(false);
    expect(t(undefined)).toBe(false);
  });

  it('a peer inside a trusted range may forward the host; one outside may not', () => {
    const fwd = { host: 'api.internal', 'x-forwarded-host': 'hospitalia.localhost' };
    expect(resolveRequestHost(fwd, '10.0.3.4', ['10.0.0.0/16'], false)).toMatchObject({ ok: true, hostname: 'hospitalia.localhost', viaProxy: true });
    expect(resolveRequestHost(fwd, '10.9.3.4', ['10.0.0.0/16'], false)).toMatchObject({ ok: false, reason: 'untrusted_forwarded' });
  });

  it('rejects malformed entries at start-up, and a catch-all range in production', () => {
    const base = { DATABASE_URL: 'postgres://hl_app:x@db/hl', AUTH_ISSUER: 'https://idp.example.test', AUTH_CLIENT_ID: 'c', AUTH_CLIENT_SECRET: 's'.repeat(32), SESSION_SECRET: 'k'.repeat(48) };
    for (const bad of ['not-an-ip', '10.0.0.0/33', '10.0.0.0/x', '2001:db8::/129']) {
      expect(() => loadEnv({ ...base, TRUSTED_PROXY_IPS: bad }), bad).toThrow(/TRUSTED_PROXY_IPS/);
    }
    const prod = { ...base, NODE_ENV: 'production', INTERNAL_PROXY_KEYS: `k-pat-1=patient:${'p'.repeat(40)}`, API_HOST: '0.0.0.0' };
    expect(() => loadEnv({ ...prod, TRUSTED_PROXY_IPS: '0.0.0.0/0' })).toThrow(/TRUSTED_PROXY_IPS/);
    expect(() => loadEnv({ ...prod, TRUSTED_PROXY_IPS: '::/0' })).toThrow(/TRUSTED_PROXY_IPS/);
    expect(loadEnv({ ...prod, TRUSTED_PROXY_IPS: '10.0.0.0/16,10.1.0.0/16' }).TRUSTED_PROXY_IPS).toEqual(['10.0.0.0/16', '10.1.0.0/16']);
  });
});
