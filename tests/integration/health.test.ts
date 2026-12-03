/**
 * E-13 (ADR-0014 §10): load-balancer health checks. The ALB sends the target's IP as Host, so health routes must not need a tenant;
 * liveness never touches the database (a database outage must not restart healthy tasks), readiness does. Only these routes are
 * tenant-less. API connections outlive the ALB idle timeout (60 s), or the ALB reuses a closed socket and returns 502.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack } from './helpers.js';

let stack: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => {
  stack = await startStack();
});
afterAll(async () => {
  await stack.stop();
});

describe('load-balancer health checks', () => {
  it('liveness answers without a tenant host and without caching', async () => {
    const r = await stack.call('GET', '/api/v1/health/live', { host: '10.0.3.17:4000' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok' });
    expect(r.headers['cache-control']).toContain('no-store');
  });

  it('readiness checks the database without a tenant host', async () => {
    const r = await stack.call('GET', '/api/v1/health/ready', { host: '10.0.3.17:4000' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ status: 'ok' });
  });

  it('the existing health route is unchanged', async () => {
    const r = await stack.call('GET', '/api/v1/health', { host: '10.0.3.17:4000' });
    expect(r.status).toBe(200);
  });

  it('no other route becomes tenant-less', async () => {
    const r = await stack.call('GET', '/api/v1/health/anything', { host: '10.0.3.17:4000' });
    expect(r.status).not.toBe(200);
    expect(r.body?.error?.code).not.toBeUndefined();
  });

  it('keeps idle connections open longer than the ALB idle timeout', () => {
    const server = stack.app.getHttpServer() as import('node:http').Server;
    expect(server.keepAliveTimeout).toBeGreaterThan(60_000);
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
  });
});
