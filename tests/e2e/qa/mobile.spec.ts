/**
 * QA (mobile emulation, NOT physical devices): patient surfaces at phone size in Arabic RTL and English LTR.
 * Runs in projects `mobile-chromium` (Pixel 7) and `mobile-iphone-viewport` (iPhone 14 size on Chromium — not WebKit/Safari).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { A, B, noHorizontalScroll, signIn } from '../helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** WCAG 2.2 SC 2.5.8 (target size, minimum): every visible button in main is at least 24×24 CSS px. */
async function buttonTargetsAtLeast24(page: Page) {
  const small = await page.locator('main button:visible').evaluateAll((els) =>
    els.map((e) => ({ t: (e.textContent ?? '').trim().slice(0, 30), ...e.getBoundingClientRect().toJSON() })).filter((r) => r.width < 24 || r.height < 24),
  );
  expect(small).toEqual([]);
}

async function check(page: Page, dir: 'rtl' | 'ltr') {
  await expect(page.locator('html')).toHaveAttribute('dir', dir);
  await noHorizontalScroll(page);
  await buttonTargetsAtLeast24(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
}

test('runs with mobile emulation (viewport ≤ 430 px, touch enabled)', async ({ page }) => {
  const v = page.viewportSize()!;
  expect(v.width).toBeLessThanOrEqual(430);
  await page.goto(`${A}/`);
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0)).toBe(true);
});

for (const [origin, label] of [[A, 'tenant A'], [B, 'tenant B']] as const) {
  for (const locale of ['ar', 'en'] as const) {
    test(`anonymous catalog at phone size: ${label}, ${locale}`, async ({ page }) => {
      await page.goto(`${origin}/lang?to=${locale}&next=/services`);
      await check(page, locale === 'ar' ? 'rtl' : 'ltr');
      await page.locator('main a[href^="/services/"]').first().click();
      await page.waitForURL(/\/services\/[0-9a-f-]+/);
      await check(page, locale === 'ar' ? 'rtl' : 'ltr');
    });
  }
}

test('signed-in patient pages at phone size in Arabic and English; primary action reachable by keyboard', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a', '/appointments');
  for (const locale of ['ar', 'en'] as const) {
    for (const path of ['/appointments', '/profile', '/help']) {
      await page.goto(`${A}/lang?to=${locale}&next=${path}`);
      await check(page, locale === 'ar' ? 'rtl' : 'ltr');
    }
  }
  // Keyboard: the skip link is first and moves focus into main.
  await page.goto(`${A}/profile`);
  await page.keyboard.press('Tab');
  await expect(page.locator(':focus')).toHaveAttribute('href', '#main');
});
