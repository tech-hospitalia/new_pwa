/**
 * Gate 3b-6 (ADR-0010): a new deployment is offered as "update available"; nothing reloads until the user accepts; the old
 * cache is removed after the switch. A deployment is simulated by changing the patient app's build id (restored afterwards);
 * the service worker derives its cache version from it. Runs in `pwa-chromium` (service workers allowed).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { A, acceptE2eRelease } from './helpers';

// D-47: the service worker is served only for an accepted release; these specs exercise it on tenant A.
test.beforeAll(acceptE2eRelease);

const BUILD_ID = join(process.cwd(), 'apps/patient-web/.next/BUILD_ID');

test('3b-6: new deployment shows the update prompt, keeps typed input until accepted, then drops the old cache', async ({ page }) => {
  const original = (await readFile(BUILD_ID, 'utf8')).trim();
  try {
    await page.goto(`${A}/lang?to=en&next=/help`);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    expect(await page.evaluate(() => caches.keys())).toEqual([`hl-static-${original}`]);

    // Something the user is in the middle of: must survive until they choose to update.
    await page.evaluate(() => {
      const i = document.createElement('input');
      i.id = 'qa-draft';
      document.querySelector('main')!.appendChild(i);
    });
    await page.locator('#qa-draft').fill('half-filled form');

    const next = `qa-update-${Date.now().toString(36)}`;
    await writeFile(BUILD_ID, next);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());

    const prompt = page.getByTestId('pwa-update');
    await expect(prompt).toBeVisible();
    await expect(prompt).toContainText('A new version of this site is available.');
    await expect(page.locator('#qa-draft')).toHaveValue('half-filled form'); // no forced reload

    const reloaded = page.waitForEvent('load');
    await prompt.getByRole('button', { name: 'Update now' }).click();
    await reloaded;
    await expect.poll(() => page.evaluate(() => caches.keys())).toEqual([`hl-static-${next}`]);
  } finally {
    await writeFile(BUILD_ID, original);
  }
  expect((await readFile(BUILD_ID, 'utf8')).trim()).toBe(original);
});
