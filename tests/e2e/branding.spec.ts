/** AT01 (web), AT13 (shell scope: RTL/LTR, 320px, keyboard, automated a11y). Real browser, real API + DB. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const A = 'http://hospitalia.localhost:3000';
const B = 'http://saudi-demo.localhost:3000';

async function noHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw).toBeLessThanOrEqual(cw);
}

test('AT01: each verified domain renders only its own branding', async ({ page }) => {
  await page.goto(`${A}/`);
  await expect(page.locator('html')).toHaveAttribute('data-tenant', 'hospitalia');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('هوسبيتاليا');
  await expect(page.locator('header')).toHaveCSS('background-color', 'rgb(138, 15, 142)');
  const bodyA = await page.locator('body').innerText();
  expect(bodyA).not.toMatch(/الواحة|Oasis/);

  await page.goto(`${B}/`);
  await expect(page.locator('html')).toHaveAttribute('data-tenant', 'saudi-demo');
  await expect(page.locator('header')).toHaveCSS('background-color', 'rgb(109, 40, 217)');
  await expect(page.getByText('997')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(/هوسبيتاليا|Hospitalia/);
});

test('AT01: unknown domain is rejected without any tenant branding', async ({ page }) => {
  const res = await page.goto('http://unknown-tenant.localhost:3000/');
  expect(res?.status()).toBe(404);
  await expect(page.locator('html')).not.toHaveAttribute('data-tenant', /.+/);
  expect(await page.content()).not.toMatch(/Hospitalia|هوسبيتاليا|Oasis|الواحة/);
});

test('AT13 shell: Arabic RTL default, English LTR toggle, localized copy', async ({ page }) => {
  await page.goto(`${A}/`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await page.getByRole('link', { name: /English/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Welcome to Hospitalia Demo');
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toBeVisible();
});

for (const locale of ['ar', 'en'] as const) {
  test(`AT13 shell: 320px viewport has no horizontal overflow (${locale})`, async ({ page, context }) => {
    await context.addCookies([{ name: 'hl_locale', value: locale, url: A }]);
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of ['/', '/help', '/profile', '/privacy']) {
      await page.goto(`${A}${path}`);
      await noHorizontalScroll(page);
    }
  });

  test(`AT13 shell: automated WCAG 2.2 A/AA scan finds no violations (${locale})`, async ({ page, context }) => {
    await context.addCookies([{ name: 'hl_locale', value: locale, url: B }]);
    for (const path of ['/', '/profile', '/help']) {
      await page.goto(`${B}${path}`);
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      expect(r.violations.map((v) => `${path}: ${v.id}`)).toEqual([]);
    }
  });
}

test('AT13 shell: keyboard — skip link is first focus and moves to main', async ({ page }) => {
  await page.goto(`${A}/`);
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'انتقل إلى المحتوى الرئيسي' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
});

test('security headers on pages', async ({ page }) => {
  const res = await page.goto(`${A}/`);
  const h = res!.headers();
  const csp = h['content-security-policy']!;
  expect(csp).toContain("frame-ancestors 'none'");
  // R-13: scripts are allowed by per-request nonce only — never 'unsafe-inline'.
  const scriptSrc = csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'))!;
  expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9+/=]+'/);
  expect(scriptSrc).not.toContain('unsafe-inline');
  const nonce = /'nonce-([^']+)'/.exec(scriptSrc)![1];
  const scripts = await page.locator('script').evaluateAll((els) => els.map((e) => (e as HTMLScriptElement).nonce));
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.every((n) => n === nonce)).toBe(true);
  expect(h['permissions-policy']).toContain('camera=()');
  expect(h['cache-control']).toContain('no-store');
  expect(h['x-powered-by']).toBeUndefined();
});
