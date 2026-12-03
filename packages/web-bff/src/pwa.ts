/**
 * PWA contract (ADR-0010): installable patient site with a static-only service worker.
 * The worker caches versioned build assets, the generic offline page and its icon — never API responses, never
 * private HTML, never anything in IndexedDB or localStorage. Writes are online-only; nothing is queued.
 */

export const OFFLINE_PATH = '/offline';
export const PRECACHE: readonly string[] = [OFFLINE_PATH, '/icon-192.png'];
const STATIC_PREFIX = '/_next/static/';

/** The single caching rule. The generated worker embeds this exact function, so the unit tests cover what ships. */
export function isCacheableRequest(url: URL, method: string, sameOrigin: boolean): boolean {
  if (method !== 'GET' || !sameOrigin) return false;
  if (url.pathname.startsWith('/_next/static/')) return true;
  return url.search === '' && (url.pathname === '/offline' || url.pathname === '/icon-192.png');
}

const VERSION = /^[A-Za-z0-9._-]{1,64}$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;

export interface ManifestInput {
  name: string;
  shortName: string;
  lang: 'ar' | 'en';
  dir: 'rtl' | 'ltr';
  themeColor: string;
  backgroundColor: string;
}

/** Tenant-branded manifest. Same id/scope on every tenant: each tenant is its own origin, so installs never mix. */
export function buildManifest(t: ManifestInput): Record<string, unknown> {
  if (!HEX.test(t.themeColor) || !HEX.test(t.backgroundColor)) throw new Error('manifest colours must be validated #RRGGBB tokens');
  return {
    id: '/',
    name: t.name,
    short_name: t.shortName,
    lang: t.lang,
    dir: t.dir,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    theme_color: t.themeColor,
    background_color: t.backgroundColor,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-512.png?maskable', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

/**
 * Service worker source for one build. Navigations go to the network; only when the network fails is the generic
 * offline page shown. Static assets are cache-first (content-hashed URLs). Old caches are removed on activate.
 * Messages: SKIP_WAITING (user accepted the update prompt), CLEAR (sign-out).
 */
export function buildServiceWorker(version: string): string {
  if (!VERSION.test(version)) throw new Error('invalid build version');
  return `'use strict';
const CACHE = 'hl-static-${version}';
const PRECACHE = ${JSON.stringify(PRECACHE)};
const STATIC_PREFIX = '${STATIC_PREFIX}';
const isCacheableRequest = ${isCacheableRequest.toString()};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') self.skipWaiting();
  if (type === 'CLEAR') event.waitUntil(caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (req.mode === 'navigate' && req.method === 'GET' && sameOrigin) {
    // Network only for pages (private HTML is never stored); generic offline page when the network is unavailable.
    event.respondWith(fetch(req).catch(() => caches.open(CACHE).then((c) => c.match('${OFFLINE_PATH}')).then((r) => r || Response.error())));
    return;
  }
  if (!isCacheableRequest(url, req.method, sameOrigin) || !url.pathname.startsWith(STATIC_PREFIX)) return;
  event.respondWith(
    caches.open(CACHE).then((c) =>
      c.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') c.put(req, res.clone());
        return res;
      })),
    ),
  );
});
`;
}
