/**
 * R-27 / QA-01: sign-in (and availability) throttling must be per client, not per BFF. The API sees only the BFF's address, so
 * the BFF forwards the client IP inside the R-14 signature; the API trusts it only from a trusted, correctly signed BFF.
 * Synthetic tenant A only. Client addresses are from TEST-NET-3 (203.0.113.0/24, RFC 5737).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
// Server-only BFF module (ADR-0018, W-11); the integration project resolves 'server-only' as a server build does (vitest.config.ts).
import { signInternal } from '../../packages/web-bff/src/internal-auth.js';
import { startStack } from './helpers.js';

const SECRET = 'r27-test-secret-0123456789abcdef0123456789';
const HOST = SEED.tenantA.host;
const CALLBACK = '/api/v1/auth/callback?state=forged&code=x';
let S: Awaited<ReturnType<typeof startStack>>;

beforeAll(async () => {
  // The test client connects from 127.0.0.1, standing in for the BFF.
  S = await startStack({ env: { TRUSTED_PROXY_IPS: '127.0.0.1', INTERNAL_PROXY_SECRET: SECRET } });
});
afterAll(async () => {
  await S.stop();
});

/** A request as the BFF forwards it: forwarded host + client IP, signed together. */
function viaBff(path: string, clientIp: string, signedIp = clientIp) {
  const sig = signInternal(SECRET, { ts: Math.floor(Date.now() / 1000), method: 'GET', host: HOST, path, clientIp: signedIp });
  return S.call('GET', path, { host: 'bff.internal', 'x-forwarded-host': HOST, 'x-forwarded-proto': 'http', 'x-hl-internal': sig, 'x-hl-client-ip': clientIp });
}

describe('R-27 per-client sign-in throttling behind the BFF', () => {
  it('two people at one clinic do not share a sign-in limit', async () => {
    for (let i = 0; i < 20; i++) expect((await viaBff(CALLBACK, '203.0.113.10')).status).not.toBe(429);
    expect((await viaBff(CALLBACK, '203.0.113.10')).status).toBe(429); // the 21st attempt from this person is refused
    expect((await viaBff(CALLBACK, '203.0.113.20')).status).not.toBe(429); // a colleague on another address is not
  });

  it('a client IP the BFF did not sign is rejected, so it cannot be used to dodge the limit', async () => {
    const r = await viaBff(CALLBACK, '203.0.113.30', '203.0.113.31');
    expect(r.status).toBe(400);
  });

  it('a client IP header sent straight to the API (not via the BFF) is ignored', async () => {
    // Direct callers are keyed on their own address, whatever they claim.
    const direct = (ip: string) => S.call('GET', CALLBACK, { host: HOST, 'x-hl-client-ip': ip });
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await direct(`198.51.100.${i + 1}`)).status);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  });

  it('availability lookups are limited per person too', async () => {
    const path = `/api/v1/services/${SEED.services.aConsult}/availability?days=1`;
    for (let i = 0; i < 120; i++) expect((await viaBff(path, '203.0.113.40')).status).not.toBe(429);
    expect((await viaBff(path, '203.0.113.40')).status).toBe(429);
    expect((await viaBff(path, '203.0.113.50')).status).not.toBe(429);
  });
});
