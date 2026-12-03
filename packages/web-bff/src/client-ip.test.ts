import { describe, expect, it } from 'vitest';
import { clientIpFromForwarded, ingressHops } from './client-ip.js';

describe('R-27 client IP behind trusted ingress hops', () => {
  it('takes the address the nearest trusted hop recorded, never one the browser wrote further left', () => {
    expect(clientIpFromForwarded('203.0.113.7', 1)).toBe('203.0.113.7');
    expect(clientIpFromForwarded('198.51.100.66, 203.0.113.7', 1)).toBe('203.0.113.7');
    expect(clientIpFromForwarded('198.51.100.66, 203.0.113.7, 10.0.0.2', 2)).toBe('203.0.113.7');
    expect(clientIpFromForwarded(' 2001:db8::1 ', 1)).toBe('2001:db8::1');
    expect(clientIpFromForwarded('::ffff:127.0.0.1', 1)).toBe('::ffff:127.0.0.1');
  });

  it('gives no client IP when it cannot be trusted', () => {
    expect(clientIpFromForwarded(null, 1)).toBeUndefined();
    expect(clientIpFromForwarded('203.0.113.7', 2)).toBeUndefined(); // fewer entries than trusted hops
    expect(clientIpFromForwarded('not-an-ip', 1)).toBeUndefined();
    expect(clientIpFromForwarded('203.0.113.7', 0)).toBeUndefined();
  });

  it('requires the hop count in production; outside production the app server itself is the one hop', () => {
    expect(() => ingressHops({ NODE_ENV: 'production' })).toThrow(/TRUSTED_INGRESS_HOPS/);
    expect(() => ingressHops({ NODE_ENV: 'production', TRUSTED_INGRESS_HOPS: '0' })).toThrow(/TRUSTED_INGRESS_HOPS/);
    expect(() => ingressHops({ NODE_ENV: 'production', TRUSTED_INGRESS_HOPS: 'two' })).toThrow(/TRUSTED_INGRESS_HOPS/);
    expect(ingressHops({ NODE_ENV: 'production', TRUSTED_INGRESS_HOPS: '2' })).toBe(2);
    expect(ingressHops({ NODE_ENV: 'test' })).toBe(1);
  });
});

describe('ADR-0014 (E-6): forwardedProto', () => {
  it('an explicit PUBLIC_PROTO always wins (next start runs with NODE_ENV=production even on local plain-HTTP hosts)', async () => {
    const { forwardedProto } = await import('./client-ip.js');
    expect(forwardedProto({ NODE_ENV: 'production', PUBLIC_PROTO: 'http' })).toBe('http');
    expect(forwardedProto({ NODE_ENV: 'development', PUBLIC_PROTO: 'https' })).toBe('https');
  });
  it('without it, production assumes https (fail safe) and anything else http', async () => {
    const { forwardedProto } = await import('./client-ip.js');
    expect(forwardedProto({ NODE_ENV: 'production' })).toBe('https');
    expect(forwardedProto({ NODE_ENV: 'test' })).toBe('http');
  });
});
