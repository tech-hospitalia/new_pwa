import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { resolveRequestHost } from './host.js';
import { canonicalInternal, parseInternalKeys, verifyInternal, verifyInternalV2 } from './internal-auth.js';

const SECRET = 'test-internal-secret-0123456789abcdef';
const REQ = { method: 'GET', host: 'saudi-demo.localhost:3000', path: '/api/v1/me?x=1' };
// Known-answer vector shared with packages/web-bff/src/internal-auth.test.ts (same value asserted there): both sides
// must agree byte for byte without importing each other's code.
const VECTOR = { ts: 1_800_000_000, sig: 'ba98c80b9f49b21324d842a6e43cb27a2c156d6952186958e816922abed412d2' };
const header = (ts: number, sig: string) => `${ts}.${sig}`;
const sign = (secret: string, r: { ts: number; method: string; host: string; path: string }) =>
  header(r.ts, createHmac('sha256', secret).update(canonicalInternal(r)).digest('hex'));

describe('R-14 internal BFF→API signature', () => {
  it('R-27: binds the client IP the BFF forwards (shared vector with packages/web-bff)', () => {
    const ip = '203.0.113.7';
    expect(canonicalInternal({ ...REQ, ts: VECTOR.ts, clientIp: ip })).toBe('1800000000\nGET\nsaudi-demo.localhost:3000\n/api/v1/me?x=1\n203.0.113.7');
    const h = `${VECTOR.ts}.b456d9da651fc7cc44cb57e9a0575c0a43fcb1039dfbe79661c1f4c8ee007839`;
    expect(verifyInternal(SECRET, h, { ...REQ, clientIp: ip }, VECTOR.ts * 1000)).toBe(true);
    expect(verifyInternal(SECRET, h, { ...REQ, clientIp: '203.0.113.8' }, VECTOR.ts * 1000)).toBe(false);
    expect(verifyInternal(SECRET, h, REQ, VECTOR.ts * 1000)).toBe(false);
  });

  it('canonical string binds timestamp, method, host and path', () => {
    expect(canonicalInternal({ ...REQ, ts: VECTOR.ts })).toBe('1800000000\nGET\nsaudi-demo.localhost:3000\n/api/v1/me?x=1');
  });

  it('accepts the known-answer vector and rejects tampering, wrong secret and stale timestamps', () => {
    const header = `${VECTOR.ts}.${VECTOR.sig}`;
    expect(sign(SECRET, { ...REQ, ts: VECTOR.ts })).toBe(header);
    const at = (s: number) => s * 1000;
    expect(verifyInternal(SECRET, header, REQ, at(VECTOR.ts + 30))).toBe(true);
    expect(verifyInternal(SECRET, header, { ...REQ, host: 'hospitalia.localhost:3000' }, at(VECTOR.ts))).toBe(false);
    expect(verifyInternal(SECRET, header, { ...REQ, path: '/api/v1/admin/metrics' }, at(VECTOR.ts))).toBe(false);
    expect(verifyInternal(SECRET, header, { ...REQ, method: 'POST' }, at(VECTOR.ts))).toBe(false);
    expect(verifyInternal(`${SECRET}x`, header, REQ, at(VECTOR.ts))).toBe(false);
    expect(verifyInternal(SECRET, header, REQ, at(VECTOR.ts + 61))).toBe(false);
    expect(verifyInternal(SECRET, header, REQ, at(VECTOR.ts - 61))).toBe(false);
    for (const bad of [undefined, '', 'x', '1800000000.zz', '1800000000.']) expect(verifyInternal(SECRET, bad, REQ, at(VECTOR.ts))).toBe(false);
  });

  it('with a secret configured, forwarded headers from a trusted IP still need a valid signature', () => {
    const now = Date.now();
    const ts = Math.floor(now / 1000);
    const base = { host: '127.0.0.1:4000', 'x-forwarded-host': 'saudi-demo.localhost:3000', 'x-forwarded-proto': 'http' };
    const internal = { secret: SECRET, method: 'GET', path: '/api/v1/me?x=1', now };
    expect(resolveRequestHost(base, '127.0.0.1', ['127.0.0.1'], false, internal)).toEqual({ ok: false, reason: 'untrusted_forwarded' });
    const signed = { ...base, 'x-hl-internal': sign(SECRET, { ...REQ, ts }) };
    expect(resolveRequestHost(signed, '127.0.0.1', ['127.0.0.1'], false, internal)).toMatchObject({ ok: true, hostname: 'saudi-demo.localhost' });
    // A valid signature does not make an untrusted peer trusted.
    expect(resolveRequestHost(signed, '203.0.113.7', ['127.0.0.1'], false, internal)).toEqual({ ok: false, reason: 'untrusted_forwarded' });
  });
});

describe('D-51 (8) internal signature v2', () => {
  const BODY_SHA = '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862';
  const KEYS = parseInternalKeys(`k-patient-1=patient:${SECRET},k-admin-1=admin:${'a'.repeat(40)}`);
  const R = { method: 'POST', proto: 'https', host: 'saudi-demo.localhost:3000', path: '/api/v1/me?x=1', bodySha256: BODY_SHA, clientIp: '203.0.113.7' };
  const H = 'v2.k-patient-1.1800000000.4c2530ef39640dc20400b30f977cf3f8adddd805529755b767e8afb285b32369';
  const at = (s: number) => s * 1000;

  it('verifies the shared vector and reports the key surface', () => {
    expect(verifyInternalV2(KEYS, H, R, at(1_800_000_000))).toEqual({ kid: 'k-patient-1', surface: 'patient' });
  });

  it('rejects a changed body, proto, host, path, method or client IP, an unknown key, and a stale time', () => {
    for (const r of [{ ...R, bodySha256: '0'.repeat(64) }, { ...R, proto: 'http' }, { ...R, host: 'x.localhost' }, { ...R, path: '/api/v1/me' }, { ...R, method: 'PUT' }, { ...R, clientIp: '203.0.113.8' }]) {
      expect(verifyInternalV2(KEYS, H, r, at(1_800_000_000))).toBeNull();
    }
    expect(verifyInternalV2(KEYS, H.replace('k-patient-1', 'k-unknown'), R, at(1_800_000_000))).toBeNull();
    expect(verifyInternalV2(KEYS, H, R, at(1_800_000_000 + 61))).toBeNull();
    for (const bad of [undefined, '', H.replace('v2.', 'v3.'), `1800000000.${'a'.repeat(64)}`]) expect(verifyInternalV2(KEYS, bad, R, at(1_800_000_000))).toBeNull();
  });

  it('parses keys strictly: kid=surface:secret, known surfaces, secrets of at least 32 characters', () => {
    expect(KEYS.get('k-admin-1')?.surface).toBe('admin');
    for (const bad of ['k1=patient:short', 'k1=nurse:' + 'x'.repeat(32), '=patient:' + 'x'.repeat(32), 'k 1=patient:' + 'x'.repeat(32), 'k1patient' + 'x'.repeat(32)]) {
      expect(() => parseInternalKeys(bad)).toThrow();
    }
  });
});
