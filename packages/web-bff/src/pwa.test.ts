import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildManifest, buildServiceWorker, isCacheableRequest, OFFLINE_PATH, PRECACHE } from './pwa.js';
import { buildCsp } from './security.js';

const o = 'https://hospitalia.example.test';
const u = (p: string) => new URL(p, o);

describe('service worker caching policy (ADR-0010)', () => {
  it.each([
    ['/_next/static/chunks/app-1a2b.js', true],
    ['/_next/static/css/9f.css', true],
    ['/offline', true],
    ['/icon-192.png', true],
    ['/', false],
    ['/appointments', false],
    ['/appointments/0a0a0a0a-0000-4000-8000-00000000000a', false],
    ['/profile', false],
    ['/api/v1/me', false],
    ['/api/v1/appointments', false],
    ['/manifest.webmanifest', false],
    ['/sw.js', false],
    ['/_next/image?url=x', false],
    ['/_next/static/../../api/v1/me', false],
    ['/offline?next=/profile', false],
  ])('%s → %s', (path, expected) => {
    expect(isCacheableRequest(u(path), 'GET', true)).toBe(expected);
  });

  it('never caches non-GET or cross-origin requests', () => {
    expect(isCacheableRequest(u('/_next/static/a.js'), 'POST', true)).toBe(false);
    expect(isCacheableRequest(u('/_next/static/a.js'), 'GET', false)).toBe(false);
  });

  it('precache list is only the generic offline page and its icon', () => {
    expect(PRECACHE).toEqual([OFFLINE_PATH, '/icon-192.png']);
    for (const p of PRECACHE) expect(isCacheableRequest(u(p), 'GET', true)).toBe(true);
  });
});

describe('generated service worker', () => {
  /** Runs the worker source in a sandbox and returns its registered handlers and cache name. */
  function load(version: string) {
    const handlers: Record<string, (e: unknown) => void> = {};
    const sandbox = {
      self: { addEventListener: (t: string, f: (e: unknown) => void) => (handlers[t] = f), location: { origin: o }, skipWaiting: () => undefined, clients: { claim: () => undefined } },
      caches: {},
      URL,
      fetch: () => Promise.reject(new Error('offline')),
    };
    vm.runInNewContext(buildServiceWorker(version), sandbox);
    return handlers;
  }

  it('registers install, activate, fetch and message handlers only', () => {
    expect(Object.keys(load('v1')).sort()).toEqual(['activate', 'fetch', 'install', 'message']);
  });

  it('embeds the same allowlist as the unit-tested policy (no /api, no private pages)', () => {
    const src = buildServiceWorker('v1');
    expect(src).toContain("'/_next/static/'");
    expect(src).not.toMatch(/['"]\/api|['"]\/appointments|['"]\/profile|indexedDB|localStorage|sync/);
  });

  it('ignores (does not respond to) API and private navigations other than serving the offline page on network failure', () => {
    const h = load('v1');
    let responded = false;
    h.fetch!({ request: { url: `${o}/api/v1/me`, method: 'GET', mode: 'cors' }, respondWith: () => (responded = true) });
    expect(responded).toBe(false);
    h.fetch!({ request: { url: `${o}/api/v1/appointments`, method: 'POST', mode: 'cors' }, respondWith: () => (responded = true) });
    expect(responded).toBe(false);
  });

  it('cache name changes with the build version so old caches are deleted on activate', () => {
    expect(buildServiceWorker('build-a')).toContain('hl-static-build-a');
    expect(buildServiceWorker('build-b')).not.toContain('hl-static-build-a');
    expect(() => buildServiceWorker("x'; alert(1); '")).toThrow();
  });
});

describe('tenant web manifest', () => {
  const m = buildManifest({ name: 'Hospitalia Demo', shortName: 'Hospitalia', lang: 'ar', dir: 'rtl', themeColor: '#155E75', backgroundColor: '#FFFFFF' });

  it('has a stable id, root scope and standalone display', () => {
    expect(m).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone', lang: 'ar', dir: 'rtl', name: 'Hospitalia Demo', short_name: 'Hospitalia' });
  });

  it('declares 192 and 512 PNG icons, including a maskable one', () => {
    const icons = m.icons as { src: string; sizes: string; type: string; purpose?: string }[];
    expect(icons.map((i) => i.sizes).sort()).toEqual(['192x192', '512x512', '512x512']);
    expect(icons.every((i) => i.type === 'image/png')).toBe(true);
    expect(icons.some((i) => i.purpose === 'maskable')).toBe(true);
  });

  it('rejects colours that are not validated hex tokens', () => {
    expect(() => buildManifest({ name: 'x', shortName: 'x', lang: 'en', dir: 'ltr', themeColor: 'red;}', backgroundColor: '#fff' })).toThrow();
  });
});

describe('CSP for the PWA', () => {
  it('allows only same-origin workers and manifests', () => {
    const csp = buildCsp({ nonce: 'n', dev: false, idpOrigin: '' });
    expect(csp).toContain("worker-src 'self'");
    expect(csp).toContain("manifest-src 'self'");
  });
});
