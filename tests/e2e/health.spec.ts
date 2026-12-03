/**
 * E-13 (ADR-0014 §10): ALB target health checks send the target's IP as Host. /healthz answers for any Host without calling the API
 * and without tenant data; every other page still requires a verified tenant host.
 */
import { expect, test } from '@playwright/test';

for (const port of [3000, 3001, 3002]) {
  test(`/healthz on :${port} answers for an IP host; pages on that host stay rejected`, async ({ request }) => {
    const r = await request.get(`http://127.0.0.1:${port}/healthz`);
    expect(r.status()).toBe(200);
    expect(await r.json()).toEqual({ status: 'ok' });
    expect(r.headers()['cache-control']).toContain('no-store');
    expect((await request.get(`http://127.0.0.1:${port}/`)).status()).toBe(404);
  });
}
