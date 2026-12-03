/**
 * Phase 3b PWA gates (ADR-0010), automated part. Real-device checks (Android Chrome install, iPhone Safari / Home Screen,
 * real back/forward cache restoration) are manual release evidence: Playwright does not reproduce real BFCache restoration.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { A, acceptE2eRelease, B, signIn } from './helpers';

// D-47: the service worker is served only for an accepted release; these specs exercise it on tenant A.
test.beforeAll(acceptE2eRelease);

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function cachedUrls(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname + new URL(r.url).search);
    return out;
  });
}

/** Waits until the static-only worker is active and controls the page (first install claims open clients). */
async function controlled(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

test('3b-1: each tenant host serves its own manifest; unknown hosts serve none', async ({ page }) => {
  const get = async (origin: string) => {
    await page.goto(`${origin}/`);
    return page.evaluate(async () => {
      const r = await fetch('/manifest.webmanifest');
      const icon = await fetch('/icon-192.png');
      return { status: r.status, body: r.ok ? await r.json() : null, iconType: icon.headers.get('content-type') };
    });
  };
  const a = await get(A);
  const b = await get(B);
  expect(a.body).toMatchObject({ id: '/', start_url: '/', scope: '/', display: 'standalone' });
  expect(a.body.name).not.toBe(b.body.name);
  expect(a.body.theme_color).not.toBe(b.body.theme_color);
  for (const m of [a.body, b.body]) expect(['ar', 'en']).toContain(m.lang);
  expect(a.iconType).toBe('image/png');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  await page.goto('http://unknown-tenant.localhost:3000/');
  expect(await page.evaluate(async () => (await fetch('/manifest.webmanifest')).status)).toBe(404);
});

test('3b-3/3b-4/3b-5: signed-in browsing caches only static assets; offline shows the generic page; sign-out clears caches', async ({ page, context }) => {
  await signIn(page, A, 'syn-patient-a', '/appointments');
  await controlled(page);
  for (const p of ['/appointments', '/profile', '/services', '/']) await page.goto(`${A}${p}`);
  const urls = await cachedUrls(page);
  expect(urls).toContain('/offline');
  for (const u of urls) expect(u.startsWith('/_next/static/') || u === '/offline' || u === '/icon-192.png').toBe(true);

  await context.setOffline(true);
  await expect(page.getByTestId('offline-notice')).toContainText(/offline|غير متصل/);
  await page.goto(`${A}/appointments`).catch(() => undefined);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/غير متصل|You are offline/);
  expect(await page.content()).not.toMatch(/Synthetic Patient-A|aaaa1001/);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await context.setOffline(false);

  await page.goto(`${A}/profile`);
  await page.getByRole('button', { name: /Sign out|تسجيل الخروج/ }).click();
  await page.waitForURL(`${A}/`);
  // Sign-out removed every cache; only static assets of the signed-out page may be cached again, never private data.
  for (const u of await cachedUrls(page)) expect(u.startsWith('/_next/static/')).toBe(true);
});

test('3b-10 (automated part): private pages are no-store and a back/forward restore hides content and reloads', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a', '/appointments');
  const res = await page.goto(`${A}/appointments`);
  expect(res!.headers()['cache-control']).toContain('no-store');
  const api = await page.evaluate(async () => (await fetch('/api/v1/me')).headers.get('cache-control'));
  expect(api).toContain('no-store');
  // Simulate the restore event: the handler must hide the page before anything paints and then reload from the server.
  const reloaded = page.waitForEvent('load');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await reloaded;
  await expect(page.locator('html')).not.toHaveAttribute('data-privacy-hidden', '');
  // pagehide into the cache hides the snapshot.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await expect(page.locator('html')).toHaveAttribute('data-privacy-hidden', '');
});
