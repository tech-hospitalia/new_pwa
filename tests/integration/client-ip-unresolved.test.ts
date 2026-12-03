/**
 * D-51 (9), advisor decision 2026-12-02: a request that reaches the API through the BFF without a resolvable client address is not keyed
 * on the BFF's own address (which would put every user of a tenant into one sign-in limit after a single load-balancer mistake). It is
 * counted in a separate "unresolved" group and logged as `client_ip_unresolved` so it can be alarmed on; it is not refused.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { signInternal } from '../../packages/web-bff/src/internal-auth.js';
import { startStack } from './helpers.js';

const SECRET = 'd51-unresolved-secret-0123456789abcdef0123';
const HOST = SEED.tenantA.host;
const CALLBACK = '/api/v1/auth/callback?state=forged&code=x';
let S: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => {
  S = await startStack({ env: { TRUSTED_PROXY_IPS: '127.0.0.1', INTERNAL_PROXY_SECRET: SECRET, HL_SILENT_LOGS: 'false' } });
});
afterAll(async () => {
  await S.stop();
});

function viaBff(clientIp?: string) {
  const sig = signInternal(SECRET, { ts: Math.floor(Date.now() / 1000), method: 'GET', host: HOST, path: CALLBACK, ...(clientIp ? { clientIp } : {}) });
  return S.call('GET', CALLBACK, {
    host: 'bff.internal',
    'x-forwarded-host': HOST,
    'x-forwarded-proto': 'http',
    'x-hl-internal': sig,
    ...(clientIp ? { 'x-hl-client-ip': clientIp } : {}),
  });
}

describe('D-51 (9) unresolved client address', () => {
  it('is served (not refused), logged for alarms, and counted apart from the BFF address and real clients', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stdout, 'write').mockImplementation((s) => (lines.push(String(s)), true));
    const first = await viaBff();
    spy.mockRestore();
    expect(first.status).not.toBe(503);
    expect(first.status).not.toBe(429);
    expect(lines.some((l) => l.includes('"event":"client_ip_unresolved"'))).toBe(true);
    // Exhaust the unresolved group (20 sign-in attempts per window, R-27)…
    for (let i = 0; i < 19; i++) await viaBff();
    expect((await viaBff()).status).toBe(429);
    // …which does not touch a real client's limit, nor direct callers keyed on 127.0.0.1 (the BFF's own address).
    expect((await viaBff('203.0.113.60')).status).not.toBe(429);
    expect((await S.call('GET', CALLBACK, { host: HOST })).status).not.toBe(429);
  });
});
