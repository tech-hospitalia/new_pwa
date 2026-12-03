/**
 * D-47 (D-43 (b)): the patient app's service worker — what installs, caches and offers updates — is served only for a release the
 * tenant's clinical owner has accepted. Tenant A's supervisor accepts the E2E release (seeded here); tenant B has no acceptance, so
 * its /sw.js is held (503) and no worker installs or offers an update. Runs in `pwa-chromium` (service workers allowed).
 */
import { expect, test } from '@playwright/test';
import { A, acceptE2eRelease, B } from './helpers';

test.beforeAll(acceptE2eRelease);

test('D-47: an accepted release serves the service worker; an unaccepted one holds it and nothing installs', async ({ page }) => {
  // Through the browser: tenant hosts are *.localhost names that only the browser resolves.
  const a = (await page.goto(`${A}/sw.js`))!;
  expect(a.status()).toBe(200);
  expect(await a.text()).toContain('hl-static-');

  const b = (await page.goto(`${B}/sw.js`))!;
  expect(b.status()).toBe(503);
  expect(b.headers()['cache-control']).toContain('no-store');
  expect(await b.text()).not.toContain('self.addEventListener');

  await page.goto(`${B}/lang?to=en&next=/help`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(1500); // registration is attempted after hydration
  expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active)).toBe(false);
  await expect(page.getByTestId('pwa-update')).toHaveCount(0);
});
