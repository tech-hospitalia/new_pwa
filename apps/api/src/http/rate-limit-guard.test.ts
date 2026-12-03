/**
 * D-60 / ADR-0015 R6 Fix 4 (R15): the per-process in-memory limiter is gone as a limiter in its own right. It survives only as the
 * degraded-mode fallback inside SharedLimiter, so a new endpoint cannot quietly bring back per-task limits that multiply with the
 * number of API tasks. Runs in `pnpm test` (the CI `checks` job).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SharedLimiter } from './rate-limit.js';

const SRC = join(import.meta.dirname, '..');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
  });

describe('D-60 Fix 4: no per-process limiter outside the shared limiter', () => {
  it('the in-memory limiter is not exported, so nothing else can construct one', () => {
    const src = readFileSync(join(SRC, 'http/rate-limit.ts'), 'utf8');
    expect(src).not.toMatch(/export\s+class\s+RateLimiter\b/);
  });

  it('no source file other than rate-limit.ts refers to the in-memory limiter', () => {
    const offenders = files(SRC).filter((f) => !f.endsWith('http/rate-limit.ts') && /\bRateLimiter\b/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('inside rate-limit.ts it is constructed only by the shared limiter fallback', () => {
    const src = readFileSync(join(SRC, 'http/rate-limit.ts'), 'utf8');
    expect(src.match(/new RateLimiter\(/g)).toHaveLength(1);
    expect(src.slice(src.indexOf('class SharedLimiter'))).toMatch(/new RateLimiter\(/);
  });

  it('every controller that limits does so through the injected shared limiter', () => {
    const limited = files(SRC).filter((f) => /\.allow\(/.test(readFileSync(f, 'utf8')) && !f.endsWith('http/rate-limit.ts'));
    expect(limited.length).toBeGreaterThan(0);
    for (const f of limited) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).toMatch(/\blimiter\.allow\(/);
      expect(src, f).toMatch(/\b(LIMITER|SharedLimiter)\b/);
    }
  });

  it('Fix 3: the limiter store holds rate-limit counters only — no other module opens a store connection (sessions stay in PostgreSQL)', () => {
    const storeClients = files(SRC).filter((f) => /from ['"](ioredis|iovalkey|redis)['"]/.test(readFileSync(f, 'utf8')));
    expect(storeClients.map((f) => f.slice(SRC.length + 1))).toEqual(['http/rate-limit.ts']);
    const sessions = readFileSync(join(SRC, 'domains/identity/sessions.ts'), 'utf8');
    expect(sessions).not.toMatch(/ioredis|LIMITER|SharedLimiter/);
  });

  it('R15 Fix 1: a per-user key is the stable internal user id — an email or phone number is refused at run time', async () => {
    const L = new SharedLimiter({ mode: 'memory', hash: { secret: 'g'.repeat(40), keyId: 'k1' }, timeoutMs: 8 });
    const tenant = '00000000-0000-4000-8000-000000000001';
    await expect(L.allow('booking', tenant, { kind: 'user', value: '7d1f2a50-3c4b-4d5e-8f60-718293a4b5c6' })).resolves.toBe(true);
    await expect(L.allow('booking', tenant, { kind: 'user', value: 'patient@example.test' })).rejects.toThrow(/internal user id/);
    await expect(L.allow('booking', tenant, { kind: 'user', value: '+966500000000' })).rejects.toThrow(/internal user id/);
  });

  it('R15 Fix 1: every per-user limit is keyed by the internal user id (actor.userId, or userId from upsert_user_identity / a uuid path)', () => {
    const calls = files(SRC).flatMap((f) => (readFileSync(f, 'utf8').match(/kind: 'user', value: [^}]+/g) ?? []).map((c) => [f, c.trim()] as const));
    expect(calls.length).toBeGreaterThan(0);
    for (const [f, c] of calls) {
      if (c === "kind: 'user', value: actor.userId") continue;
      // Only where `userId` is the internal id: the sign-in callback (upsert_user_identity) and the admin unlock (parsed uuid path).
      expect([f.slice(SRC.length + 1), c]).toEqual(expect.arrayContaining([expect.stringMatching(/^(domains\/identity\/auth\.controller|domains\/admin\/account-locks\.controller)\.ts$/), "kind: 'user', value: userId"]));
    }
  });
});
