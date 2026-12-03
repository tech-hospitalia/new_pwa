import { afterEach, describe, expect, it, vi } from 'vitest';

// Isolated unit test: Next's request-scoped headers() is replaced with a fixed request; the API call is captured, not sent.
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'hospitalia.localhost:3000', 'x-forwarded-for': '198.51.100.66, 203.0.113.9' }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock('next/navigation', () => ({ notFound: () => {} }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('R-27 server-rendered API calls carry the client IP', () => {
  it('forwards the address recorded by the trusted hop, as the proxy does', async () => {
    vi.stubEnv('TRUSTED_INGRESS_HOPS', '1');
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { apiGet } = await import('./server.js');
    await apiGet('/api/v1/services/x/availability');
    const sent = (fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }])[1].headers;
    expect(sent['x-hl-client-ip']).toBe('203.0.113.9');
  });
});
