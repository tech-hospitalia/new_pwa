/**
 * D-51 (8), advisor decision 2026-12-02: BFF→API signature v2. The API checks the signature against the request as it received it — its own
 * hash of the body, the forwarded proto — and the key's surface against the host's surface. v1 is accepted only during a time-boxed
 * transition (INTERNAL_AUTH_V1_UNTIL). Synthetic tenant A; the test client connects from 127.0.0.1, standing in for the BFF.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { signInternal, signInternalV2 } from '../../packages/web-bff/src/internal-auth.js';
import { startStack } from './helpers.js';

const PATIENT_SECRET = 'v2-patient-secret-0123456789abcdef012345';
const ADMIN_SECRET = 'v2-admin-secret-0123456789abcdef01234567';
const V1_SECRET = 'v1-legacy-secret-0123456789abcdef0123456';
const KEYS = `k-pat-1=patient:${PATIENT_SECRET},k-adm-1=admin:${ADMIN_SECRET}`;
const A = SEED.tenantA;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const now = () => Math.floor(Date.now() / 1000);

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
let LEGACY: Stack;
beforeAll(async () => {
  S = await startStack({ env: { TRUSTED_PROXY_IPS: '127.0.0.1', INTERNAL_PROXY_KEYS: KEYS, INTERNAL_PROXY_SECRET: V1_SECRET } });
});
afterAll(async () => {
  await S.stop();
  await LEGACY?.stop();
});

function v2(stack: Stack, o: { method: 'GET' | 'POST'; path: string; host: string; kid?: string; secret?: string; body?: string; signedBody?: string; proto?: 'http' | 'https'; signedProto?: 'http' | 'https' }) {
  const body = o.body;
  const sig = signInternalV2(o.secret ?? PATIENT_SECRET, {
    kid: o.kid ?? 'k-pat-1',
    ts: now(),
    method: o.method,
    proto: o.signedProto ?? o.proto ?? 'http',
    host: o.host,
    path: o.path,
    bodySha256: sha(o.signedBody ?? body ?? ''),
  });
  const headers: Record<string, string> = { host: 'bff.internal', 'x-forwarded-host': o.host, 'x-forwarded-proto': o.proto ?? 'http', 'x-hl-internal': sig };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return stack.call(o.method, o.path, headers, body === undefined ? undefined : JSON.parse(body));
}

describe('D-51 (8) signature v2 at the API', () => {
  it('accepts a correctly signed GET on the key’s own surface', async () => {
    expect((await v2(S, { method: 'GET', path: '/api/v1/tenants/current', host: A.host })).status).toBe(200);
  });

  it('a body other than the one signed is refused', async () => {
    const path = '/api/v1/auth/logout';
    const ok = await v2(S, { method: 'POST', path, host: A.host, body: '{"a":1}' });
    expect(ok.status).not.toBe(400);
    const tampered = await v2(S, { method: 'POST', path, host: A.host, body: '{"a":2}', signedBody: '{"a":1}' });
    expect(tampered.status).toBe(400);
  });

  it('a forwarded proto other than the one signed is refused', async () => {
    expect((await v2(S, { method: 'GET', path: '/api/v1/tenants/current', host: A.host, proto: 'http', signedProto: 'https' })).status).toBe(400);
  });

  it('the patient site’s key cannot speak for the admin host; the admin key can', async () => {
    expect((await v2(S, { method: 'GET', path: '/api/v1/tenants/current', host: A.adminHost })).status).toBe(400);
    expect((await v2(S, { method: 'GET', path: '/api/v1/tenants/current', host: A.adminHost, kid: 'k-adm-1', secret: ADMIN_SECRET })).status).toBe(200);
  });

  it('an unknown key id is refused', async () => {
    expect((await v2(S, { method: 'GET', path: '/api/v1/tenants/current', host: A.host, kid: 'k-old-9' })).status).toBe(400);
  });

  it('v1 is refused once the transition is over (no INTERNAL_AUTH_V1_UNTIL) and accepted while it runs', async () => {
    const v1 = (stack: Stack) =>
      stack.call('GET', '/api/v1/tenants/current', {
        host: 'bff.internal',
        'x-forwarded-host': A.host,
        'x-forwarded-proto': 'http',
        'x-hl-internal': signInternal(V1_SECRET, { ts: now(), method: 'GET', host: A.host, path: '/api/v1/tenants/current' }),
      });
    expect((await v1(S)).status).toBe(400);
    LEGACY = await startStack({
      env: { TRUSTED_PROXY_IPS: '127.0.0.1', INTERNAL_PROXY_KEYS: KEYS, INTERNAL_PROXY_SECRET: V1_SECRET, INTERNAL_AUTH_V1_UNTIL: new Date(Date.now() + 86_400_000).toISOString() },
    });
    expect((await v1(LEGACY)).status).toBe(200);
  });
});
