import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { signInternal } from './internal-auth.js';
import { createApiProxy } from './proxy.js';

const SECRET = 'proxy-test-secret-0123456789abcdef01234';
let server: http.Server;
let seen: http.IncomingHttpHeaders = {};
let base = '';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen = req.headers;
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const request = (xff: string) => ({
  method: 'GET',
  headers: new Headers({ host: 'hospitalia.localhost:3000', 'x-forwarded-for': xff }),
  nextUrl: new URL('http://hospitalia.localhost:3000/api/v1/me'),
  arrayBuffer: async () => new ArrayBuffer(0),
});
const ctx = { params: Promise.resolve({ path: ['me'] }) };

function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>) {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k];
  return fn().finally(() => {
    for (const [k, v] of Object.entries(old)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
}

describe('R-27 BFF proxy forwards the client IP inside the signature', () => {
  it('sends the address recorded by the trusted hop, signed with the request', () =>
    withEnv({ INTERNAL_PROXY_SECRET: SECRET, TRUSTED_INGRESS_HOPS: '1', NODE_ENV: 'test' }, async () => {
      const r = await createApiProxy(() => base)(request('198.51.100.66, 203.0.113.7'), ctx);
      expect(r.status).toBe(200);
      expect(seen['x-hl-client-ip']).toBe('203.0.113.7');
      const ts = Number(String(seen['x-hl-internal']).split('.')[0]);
      expect(seen['x-hl-internal']).toBe(signInternal(SECRET, { ts, method: 'GET', host: 'hospitalia.localhost:3000', path: '/api/v1/me', clientIp: '203.0.113.7' }));
    }));

  it('fails closed in production when the ingress hop count is not configured', () =>
    withEnv({ INTERNAL_PROXY_SECRET: SECRET, TRUSTED_INGRESS_HOPS: undefined, NODE_ENV: 'production' }, async () => {
      seen = {};
      const r = await createApiProxy(() => base)(request('203.0.113.7'), ctx);
      expect(r.status).toBe(503);
      expect(seen).toEqual({}); // nothing reached the API
    }));
});

describe('ADR-0014 (E-6, E-12): proxy hardening', () => {
  it('E-6: the forwarded proto comes from deployment config, never from the incoming request', () =>
    withEnv({ INTERNAL_PROXY_SECRET: SECRET, TRUSTED_INGRESS_HOPS: '1', NODE_ENV: 'production', PUBLIC_PROTO: undefined }, async () => {
      seen = {};
      // An http:// URL is what Next reports when CloudFront→ALB is plain HTTP; the public origin is still https.
      await createApiProxy(() => base)(request('203.0.113.7'), ctx);
      expect(seen['x-forwarded-proto']).toBe('https');
    }));

  it('E-12: a body over the API limit is refused before anything reaches the API', () =>
    withEnv({ TRUSTED_INGRESS_HOPS: '1', NODE_ENV: 'test' }, async () => {
      seen = {};
      const big = { ...request('203.0.113.7'), method: 'POST', headers: new Headers({ host: 'h', 'content-length': String(65 * 1024) }), arrayBuffer: async () => new ArrayBuffer(65 * 1024) };
      const r = await createApiProxy(() => base)(big, ctx);
      expect(r.status).toBe(413);
      expect(seen).toEqual({});
      const sneaky = { ...big, headers: new Headers({ host: 'h' }) }; // no content-length: measured after reading
      expect((await createApiProxy(() => base)(sneaky, ctx)).status).toBe(413);
    }));

  it('E-12: an API that does not answer in time gives 504, an unreachable one 502, both no-store', () =>
    withEnv({ TRUSTED_INGRESS_HOPS: '1', NODE_ENV: 'test' }, async () => {
      const hung = http.createServer(() => {
        /* never answers */
      });
      await new Promise<void>((r) => hung.listen(0, '127.0.0.1', r));
      const hungUrl = `http://127.0.0.1:${(hung.address() as AddressInfo).port}`;
      try {
        const slow = await createApiProxy(() => hungUrl, { timeoutMs: 200 })(request('203.0.113.7'), ctx);
        expect(slow.status).toBe(504);
        expect(slow.headers.get('cache-control')).toBe('no-store');
      } finally {
        hung.closeAllConnections();
        await new Promise<void>((r) => hung.close(() => r()));
      }
      const down = await createApiProxy(() => 'http://127.0.0.1:1')(request('203.0.113.7'), ctx);
      expect(down.status).toBe(502);
      expect(down.headers.get('cache-control')).toBe('no-store');
    }));
});
