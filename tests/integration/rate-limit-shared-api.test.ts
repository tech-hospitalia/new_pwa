/**
 * D-60 / ADR-0015: two API instances (separate apps, separate memory) behind one load balancer share their limits through Valkey. In
 * `memory` mode each instance counts alone, so the limit multiplies — the problem this ADR fixes. Real Valkey; synthetic tenant A;
 * client addresses from TEST-NET-3.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { signInternal } from '../../packages/web-bff/src/internal-auth.js';
import { startStack } from './helpers.js';
import { startValkey } from './valkey.js';

const SECRET = 'd60-shared-api-secret-0123456789abcdef012';
const HOST = SEED.tenantA.host;
const CALLBACK = '/api/v1/auth/callback?state=forged&code=x';
type Stack = Awaited<ReturnType<typeof startStack>>;
let V: Awaited<ReturnType<typeof startValkey>>;
const stacks: Stack[] = [];

beforeAll(async () => {
  V = await startValkey();
});
afterAll(async () => {
  for (const s of stacks) await s.stop();
  await V.stop();
});

async function api(mode: 'memory' | 'enforce') {
  const s = await startStack({
    env: {
      TRUSTED_PROXY_IPS: '127.0.0.1',
      INTERNAL_PROXY_SECRET: SECRET,
      RATE_LIMIT_MODE: mode,
      ...(mode === 'enforce' ? { RATE_LIMIT_STORE_URL: V.url, RATE_LIMIT_HASH_SECRET: 'd60-rate-limit-hash-secret-0123456789abcd', RATE_LIMIT_TIMEOUT_MS: '50' } : {}),
    },
  });
  stacks.push(s);
  return s;
}
const viaBff = (s: Stack, ip: string) =>
  s.call('GET', CALLBACK, {
    host: 'bff.internal',
    'x-forwarded-host': HOST,
    'x-forwarded-proto': 'http',
    'x-hl-client-ip': ip,
    'x-hl-internal': signInternal(SECRET, { ts: Math.floor(Date.now() / 1000), method: 'GET', host: HOST, path: CALLBACK, clientIp: ip }),
  });

describe('D-60 limits across two API instances', () => {
  it('memory mode: each instance counts alone, so two instances admit twice the limit (the problem)', async () => {
    const [a, b] = [await api('memory'), await api('memory')];
    let refused = 0;
    for (let i = 0; i < 20; i++) refused += Number((await viaBff(a, '203.0.113.70')).status === 429);
    for (let i = 0; i < 20; i++) refused += Number((await viaBff(b, '203.0.113.70')).status === 429);
    expect(refused).toBe(0);
  });

  it('enforce mode: the two instances share one limit through Valkey', async () => {
    const [a, b] = [await api('enforce'), await api('enforce')];
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await viaBff(a, '203.0.113.71')).status);
    for (let i = 0; i < 12; i++) statuses.push((await viaBff(b, '203.0.113.71')).status);
    expect(statuses.filter((s) => s !== 429)).toHaveLength(20);
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
  });
});
