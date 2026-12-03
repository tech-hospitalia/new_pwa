/** Duo MR!1: unknown/malformed Host floods must not grow the append-only audit table without bound. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startStack } from './helpers.js';

let S: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});

const count = async () =>
  Number((await S.admin.query<{ n: string }>(`SELECT count(*) AS n FROM app.audit_events WHERE action = 'tenant.resolve' AND result = 'denied'`)).rows[0]!.n);

describe('host denial audit sampling', () => {
  it('a request loop with one unknown host writes one audit row per minute, not one per request', async () => {
    const host = `flood-${Date.now().toString(36)}.example.test`;
    const before = await count();
    for (let i = 0; i < 40; i++) expect((await S.call('GET', '/api/v1/tenants/current', { host })).status).toBe(404);
    expect((await count()) - before).toBe(1);
  });

  it('a malformed Host is still rejected and sampled the same way', async () => {
    const before = await count();
    for (let i = 0; i < 40; i++) expect((await S.call('GET', '/api/v1/tenants/current', { host: 'bad_host!' })).status).toBe(400);
    expect((await count()) - before).toBe(1);
  });
});
