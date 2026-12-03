import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { signInternal } from './internal-auth.js';

describe('R-14 BFF request signing', () => {
  it('produces "<ts>.<hex hmac>" and changes with every bound field', () => {
    const base = { ts: 1_800_000_000, method: 'GET', host: 'saudi-demo.localhost:3000', path: '/api/v1/me?x=1' };
    const s = signInternal('test-internal-secret-0123456789abcdef', base);
    // Known-answer vector, also asserted by apps/api/src/http/internal-auth.test.ts (API verifier).
    expect(s).toBe('1800000000.ba98c80b9f49b21324d842a6e43cb27a2c156d6952186958e816922abed412d2');
    for (const v of [{ ...base, method: 'POST' }, { ...base, host: 'x.localhost' }, { ...base, path: '/api/v1/me' }, { ...base, ts: 1 }]) {
      expect(signInternal('test-internal-secret-0123456789abcdef', v)).not.toBe(s);
    }
  });

  it('R-27: binds the forwarded client IP when one is sent; the vector without it is unchanged', () => {
    const base = { ts: 1_800_000_000, method: 'GET', host: 'saudi-demo.localhost:3000', path: '/api/v1/me?x=1' };
    // Known-answer vector, also asserted by apps/api/src/http/internal-auth.test.ts.
    expect(signInternal('test-internal-secret-0123456789abcdef', { ...base, clientIp: '203.0.113.7' })).toBe(
      '1800000000.b456d9da651fc7cc44cb57e9a0575c0a43fcb1039dfbe79661c1f4c8ee007839',
    );
    expect(signInternal('test-internal-secret-0123456789abcdef', { ...base, clientIp: '203.0.113.8' })).not.toBe(
      signInternal('test-internal-secret-0123456789abcdef', { ...base, clientIp: '203.0.113.7' }),
    );
  });
});

describe('D-51 (8) BFF request signing v2', () => {
  // Known-answer vectors, also asserted by apps/api/src/http/internal-auth.test.ts (API verifier).
  const BODY_SHA = '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862'; // sha256('{"a":1}')
  const v2 = { kid: 'k-patient-1', ts: 1_800_000_000, method: 'POST', proto: 'https' as const, host: 'saudi-demo.localhost:3000', path: '/api/v1/me?x=1', bodySha256: BODY_SHA, clientIp: '203.0.113.7' };

  it('produces "v2.<kid>.<ts>.<hex>" over kid, time, method, proto, host, path, body hash and client IP', async () => {
    const { signInternalV2 } = await import('./internal-auth.js');
    expect(signInternalV2('test-internal-secret-0123456789abcdef', v2)).toBe('v2.k-patient-1.1800000000.4c2530ef39640dc20400b30f977cf3f8adddd805529755b767e8afb285b32369');
    for (const v of [{ ...v2, kid: 'k-admin-1' }, { ...v2, proto: 'http' as const }, { ...v2, bodySha256: '0'.repeat(64) }, { ...v2, clientIp: '203.0.113.8' }]) {
      expect(signInternalV2('test-internal-secret-0123456789abcdef', v)).not.toBe(signInternalV2('test-internal-secret-0123456789abcdef', v2));
    }
  });

  it('a GET carries the hash of the empty body and an empty client-IP line when none is forwarded', async () => {
    const { signInternalV2, EMPTY_BODY_SHA256 } = await import('./internal-auth.js');
    expect(EMPTY_BODY_SHA256).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    const noIp = { kid: v2.kid, ts: v2.ts, proto: v2.proto, host: v2.host, path: v2.path };
    expect(signInternalV2('test-internal-secret-0123456789abcdef', { ...noIp, method: 'GET', bodySha256: EMPTY_BODY_SHA256 })).toBe(
      'v2.k-patient-1.1800000000.2c4616fbf067e375544bd1dfc1a38f0790e66d2806e203669cf07e94836812b6',
    );
  });
});
