/**
 * D-60 / ADR-0015 (advisor decision 2026-12-02, with the board's R6 fixes): rate limits live in a shared Valkey store so they hold across API
 * instances. Real Valkey, never a mock. Synthetic tenant ids only; client addresses from TEST-NET-3 (RFC 5737).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { SharedLimiter, LIMITS } from '../../apps/api/src/http/rate-limit.js';
import { startCuttableRelay, startValkey } from './valkey.js';

let V: Awaited<ReturnType<typeof startValkey>>;
const HASH = { secret: 'test-rate-limit-hash-secret-0123456789ab', keyId: 'k1' };
const mk = (o: Partial<ConstructorParameters<typeof SharedLimiter>[0]> = {}) =>
  new SharedLimiter({ url: V.url, mode: 'enforce', hash: HASH, timeoutMs: 50, ...o });

beforeAll(async () => {
  V = await startValkey();
});
afterAll(async () => {
  await V.stop();
});

describe('D-60 shared limiter against a real Valkey', () => {
  it('Lua atomicity: 200 concurrent requests against a limit of 120 admit exactly 120', async () => {
    const L = mk();
    const t = randomUUID();
    const results = await Promise.all(Array.from({ length: 200 }, () => L.allow('availability', t, { kind: 'ip', value: '203.0.113.9' })));
    expect(results.filter(Boolean)).toHaveLength(LIMITS.availability.limit);
    await L.close();
  });

  it('a limit is shared by two limiter instances (two API tasks)', async () => {
    const [a, b] = [mk(), mk()];
    const t = randomUUID();
    let ok = 0;
    for (let i = 0; i < 15; i++) ok += Number(await a.allow('login', t, { kind: 'ip', value: '203.0.113.10' }));
    for (let i = 0; i < 15; i++) ok += Number(await b.allow('login', t, { kind: 'ip', value: '203.0.113.10' }));
    expect(ok).toBe(LIMITS.login.limit);
    await Promise.all([a.close(), b.close()]);
  });

  it('windows use the store clock: a task with a skewed clock shares the same window', async () => {
    const [a, b] = [mk(), mk()];
    const t = randomUUID();
    for (let i = 0; i < 10; i++) await a.allow('login', t, { kind: 'ip', value: '203.0.113.11' });
    const skew = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
    let ok = 0;
    for (let i = 0; i < 15; i++) ok += Number(await b.allow('login', t, { kind: 'ip', value: '203.0.113.11' }));
    skew.mockRestore();
    expect(ok).toBe(LIMITS.login.limit - 10);
    await Promise.all([a.close(), b.close()]);
  });

  it('sliding window: the full limit again after two windows; partial capacity mid-way (documented approximation)', async () => {
    const L = mk({ overrides: { login: { limit: 10, windowMs: 1_000 } } });
    const t = randomUUID();
    const burst = async () => {
      let n = 0;
      for (let i = 0; i < 12; i++) n += Number(await L.allow('login', t, { kind: 'ip', value: '203.0.113.12' }));
      return n;
    };
    // Windows are aligned to the clock: start the burst at the start of a window, so 1.5 s later exactly half of it still counts.
    // (Starting at a random point would make the expected count depend on the time the test runs — banned by D-59.)
    await new Promise((r) => setTimeout(r, 1_000 - (Date.now() % 1_000) + 20));
    expect(await burst()).toBe(10);
    await new Promise((r) => setTimeout(r, 1_500)); // half of the previous window still counts
    const mid = await burst();
    expect(mid).toBeGreaterThanOrEqual(2);
    expect(mid).toBeLessThanOrEqual(8);
    await new Promise((r) => setTimeout(r, 2_100));
    expect(await burst()).toBe(10);
    await L.close();
  });

  it('tenant isolation: tenant A exhausting its limit does not throttle tenant B from the same address', async () => {
    const L = mk();
    const [ta, tb] = [randomUUID(), randomUUID()];
    for (let i = 0; i < 25; i++) await L.allow('login', ta, { kind: 'ip', value: '203.0.113.13' });
    expect(await L.allow('login', ta, { kind: 'ip', value: '203.0.113.13' })).toBe(false);
    expect(await L.allow('login', tb, { kind: 'ip', value: '203.0.113.13' })).toBe(true);
    await L.close();
  });

  it('keys carry no raw client address; a new hash key id starts fresh counters (rotation)', async () => {
    const L = mk();
    const t = randomUUID();
    for (let i = 0; i < 25; i++) await L.allow('login', t, { kind: 'ip', value: '203.0.113.14' });
    const keys = await L.debugKeys(`*${t}*`);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys.join(' ')).not.toContain('203.0.113.14');
    const rotated = mk({ hash: { secret: 'rotated-rate-limit-hash-secret-0123456789', keyId: 'k2' } });
    expect(await rotated.allow('login', t, { kind: 'ip', value: '203.0.113.14' })).toBe(true);
    await Promise.all([L.close(), rotated.close()]);
  });

  it('per-user subjects are keyed by the internal user id, never by contact details', async () => {
    const L = mk();
    const t = randomUUID();
    const user = randomUUID();
    await L.allow('search', t, { kind: 'user', value: user });
    const keys = await L.debugKeys(`*${t}*`);
    expect(keys.some((k) => k.includes(`u:${user}`))).toBe(true);
    await L.close();
  });
});

describe('D-60 R15 HMAC key rotation is never silent', () => {
  it('a new hash key id raises one rotation event (per-address counters restart) and later calls raise none', async () => {
    const metaKey = `rl:meta:test:${randomUUID()}`; // own namespace: the CI store is shared between test files
    const seen: Array<[string | null, string]> = [];
    const onRotation = (from: string | null, to: string) => seen.push([from, to]);
    const A = mk({ metaKey, onRotation });
    await A.allow('login', randomUUID(), { kind: 'ip', value: '203.0.113.20' });
    await A.allow('login', randomUUID(), { kind: 'ip', value: '203.0.113.20' });
    expect(seen).toEqual([[null, 'k1']]); // first key recorded once
    const B = mk({ metaKey, onRotation, hash: { secret: 'rotated-rate-limit-hash-secret-0123456789', keyId: 'k2' } });
    await B.allow('login', randomUUID(), { kind: 'ip', value: '203.0.113.20' });
    await B.allow('login', randomUUID(), { kind: 'ip', value: '203.0.113.20' });
    expect(seen).toEqual([[null, 'k1'], ['k1', 'k2']]);
    await A.close();
    await B.close();
  });
});

describe('D-60 degraded mode (store unreachable)', () => {
  it('answers within the timeout budget, falls back to local limits (never unlimited), emits an alarm event, and the breaker stops calling the store', async () => {
    const relay = await startCuttableRelay(V.url);
    const events: string[] = [];
    const L = new SharedLimiter({ url: relay.url, mode: 'enforce', hash: HASH, timeoutMs: 20, onDegraded: (e) => events.push(e) });
    const t = randomUUID();
    expect(await L.allow('login', t, { kind: 'ip', value: '203.0.113.15' })).toBe(true); // healthy
    await relay.cut(); // the store dies mid-flight
    const started = Date.now();
    let ok = 0;
    const timings: number[] = [];
    for (let i = 0; i < 25; i++) {
      const s = Date.now();
      ok += Number(await L.allow('login', t, { kind: 'ip', value: '203.0.113.15' }));
      timings.push(Date.now() - s);
    }
    expect(Math.max(...timings)).toBeLessThan(200); // fail fast; never waits on a dead store
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(ok).toBe(LIMITS.login.limit); // local limiter: same limit, not unlimited
    expect(events).toContain('rate_limit_degraded');
    expect(L.breakerOpen()).toBe(true);
    await L.close();
  });
});

describe('D-60 hard single-digit-millisecond store timeout (R15)', () => {
  it('a hanging store (connection open, no answer) is abandoned at the 8 ms budget, then the breaker skips it entirely', async () => {
    const relay = await startCuttableRelay(V.url);
    const L = new SharedLimiter({ url: relay.url, mode: 'enforce', hash: HASH, timeoutMs: 8 });
    const t = randomUUID();
    expect(await L.allow('login', t, { kind: 'ip', value: '203.0.113.16' })).toBe(true); // healthy and connected
    relay.stall(); // black hole: nothing comes back, nothing errors
    const timed: number[] = [];
    for (let i = 0; i < 6; i++) {
      const s = performance.now();
      expect(await L.allow('login', t, { kind: 'ip', value: '203.0.113.16' })).toBe(true); // local fallback, never a hang
      timed.push(performance.now() - s);
    }
    // The first three calls wait for the store and are cut at the budget (proof the timeout fires, not an instant error) …
    for (const ms of timed.slice(0, 3)) {
      expect(ms).toBeGreaterThanOrEqual(7);
      expect(ms).toBeLessThan(40); // budget 8 ms + timer/event-loop slack on a shared CI runner
    }
    // … then the breaker is open and the store is not called at all.
    expect(L.breakerOpen()).toBe(true);
    for (const ms of timed.slice(3)) expect(ms).toBeLessThan(5);
    await relay.cut();
    await L.close();
  });
});

describe('D-60 shadow mode', () => {
  it('local limits enforce while the store is evaluated and disagreements are reported', async () => {
    const seen: string[] = [];
    const L = mk({ mode: 'shadow', onDiscrepancy: (d) => seen.push(d) });
    const t = randomUUID();
    // Another task already used most of the shared budget: the store says no, the local limiter still says yes.
    const other = mk();
    for (let i = 0; i < 20; i++) await other.allow('login', t, { kind: 'ip', value: '203.0.113.16' });
    expect(await L.allow('login', t, { kind: 'ip', value: '203.0.113.16' })).toBe(true);
    expect(seen).toContain('login');
    await Promise.all([L.close(), other.close()]);
  });
});
