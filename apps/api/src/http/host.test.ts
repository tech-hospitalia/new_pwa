import { describe, expect, it } from 'vitest';
import { normaliseHost, resolveRequestHost } from './host.js';

const TRUSTED = ['127.0.0.1'];

describe('normaliseHost', () => {
  it('lowercases, strips port and trailing dot', () => {
    expect(normaliseHost('Hospitalia.LOCALHOST:3000')).toBe('hospitalia.localhost');
    expect(normaliseHost('a.example.')).toBe('a.example');
  });
  it('rejects malformed values', () => {
    for (const bad of ['', 'a b', 'evil.com/x', 'x@y', '-a.com', 'a..b', 'a.com:99999999', '[::1]']) {
      expect(normaliseHost(bad)).toBeNull();
    }
  });
});

describe('resolveRequestHost', () => {
  it('uses Host when no forwarded headers', () => {
    expect(resolveRequestHost({ host: 'hospitalia.localhost:4000' }, '10.0.0.9', TRUSTED, false)).toEqual({
      ok: true,
      hostname: 'hospitalia.localhost',
      proto: 'http',
      viaProxy: false,
    });
  });
  it('honours X-Forwarded-Host only from trusted proxy', () => {
    const h = { host: '127.0.0.1:4000', 'x-forwarded-host': 'saudi-demo.localhost:3000', 'x-forwarded-proto': 'https' };
    expect(resolveRequestHost(h, '127.0.0.1', TRUSTED, false)).toMatchObject({ ok: true, hostname: 'saudi-demo.localhost', proto: 'https' });
    expect(resolveRequestHost(h, '203.0.113.7', TRUSTED, false)).toEqual({ ok: false, reason: 'untrusted_forwarded' });
  });
  it('rejects multiple forwarded hosts and RFC7239 Forwarded', () => {
    expect(resolveRequestHost({ host: 'x', 'x-forwarded-host': 'a.test, b.test' }, '127.0.0.1', TRUSTED, false)).toEqual({
      ok: false,
      reason: 'conflicting_forwarded',
    });
    expect(resolveRequestHost({ host: 'x', forwarded: 'host=a.test' }, '127.0.0.1', TRUSTED, false)).toEqual({
      ok: false,
      reason: 'conflicting_forwarded',
    });
  });
  it('rejects missing host', () => {
    expect(resolveRequestHost({}, '1.2.3.4', TRUSTED, false)).toEqual({ ok: false, reason: 'missing_host' });
  });
});
