/**
 * ADR-0020 §3 (W-13): switching language keeps the person on the page they were reading (it used to send them to the home page,
 * dropping e.g. the service they were about to book). Patient shell and admin shell.
 */
import { expect, test } from '@playwright/test';
import { A, A_ADMIN, signIn } from './helpers';

test('patient: switching language on a service page stays on that page', async ({ page }) => {
  await page.goto(`${A}/lang?to=en&next=/services`);
  const href = await page.getByRole('main').locator('a[href^="/services/"]').first().getAttribute('href');
  expect(href).toMatch(/^\/services\/[^/]+$/);
  await page.goto(`${A}${href}`);
  const path = new URL(page.url()).pathname;
  await page.getByRole('link', { name: /العربية/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(new URL(page.url()).pathname).toBe(path);
  await page.getByRole('link', { name: /English/ }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(new URL(page.url()).pathname).toBe(path);
});

test('admin: switching language on the services page stays on that page', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/services');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/services`);
  await page.getByRole('link', { name: /العربية/ }).click();
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  expect(new URL(page.url()).pathname).toBe('/services');
});
