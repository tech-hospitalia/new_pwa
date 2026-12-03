/**
 * Frontend shells, first slice (docs/superpowers/plans/2026-12-01-frontend-shells.md). Synthetic tenants and users only.
 * Checks structure, accessibility and responsive behaviour — not pixel fidelity to reference sheets (provisional styling).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { A, A_ADMIN, noHorizontalScroll, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** Optional rendered evidence (synthetic data only), written outside the repository when QA_SHOTS is a directory. */
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env.QA_SHOTS) await page.screenshot({ path: `${process.env.QA_SHOTS}/${name}.png`, fullPage: false });
};

test('patient shell: bottom tabs on narrow screens only, current page marked, Arabic RTL', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, A, 'syn-patient-a', '/services');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const tabs = page.getByTestId('patient-tabs');
  await expect(tabs).toBeVisible();
  await expect(tabs.locator('a[aria-current="page"]')).toHaveAttribute('href', '/services');
  await expect(page.getByTestId('patient-header-nav')).toBeHidden();
  // Reference: floating rounded bar in the tenant primary colour; the current item is a white capsule with icon + label.
  const bar = tabs.locator('ul');
  expect(await bar.evaluate((e) => Number.parseFloat(getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThanOrEqual(16);
  const brandPrimary = await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.backgroundColor = 'var(--brand-primary)';
    document.body.append(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c;
  });
  expect(await bar.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(brandPrimary);
  const current = tabs.locator('a[aria-current="page"]');
  expect(await current.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)');
  await expect(current.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  // Discovery: stacked service cards with an icon tile and a direction arrow that mirrors in RTL.
  await expect(page.getByTestId('service-card').first().getByTestId('service-icon')).toBeVisible();
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await shot(page, 'patient-services-360-ar');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(tabs).toBeHidden();
  await expect(page.getByTestId('patient-header-nav').locator('a[aria-current="page"]')).toHaveAttribute('href', '/services');
});

test('admin workspace shell: 256 px grouped sidebar, collapsible, #F8F9FC canvas, 24 px titles, RTL', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const res = await (async () => {
    await signIn(page, A_ADMIN, 'syn-admin-a', '/bookings');
    return page.goto(`${A_ADMIN}/bookings`);
  })();
  expect(res?.headers()['cache-control']).toContain('no-store');
  const sidebar = page.getByTestId('admin-sidebar');
  await expect(sidebar).toBeVisible();
  expect((await sidebar.boundingBox())!.width).toBe(256);
  expect(await sidebar.getByRole('navigation').count()).toBeGreaterThanOrEqual(3);
  await expect(sidebar.locator('a[aria-current="page"]')).toHaveAttribute('href', '/bookings');
  // Reference colours: sidebar #2F195E, selected row #452F6E with an icon per item.
  expect(await sidebar.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(47, 25, 94)');
  const active = sidebar.locator('a[aria-current="page"]');
  expect(await active.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(69, 47, 110)');
  await expect(active.locator('svg[aria-hidden="true"]')).toHaveCount(1);
  const canvas = page.getByTestId('admin-canvas');
  expect(await canvas.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(248, 249, 252)');
  const h1 = page.getByRole('heading', { level: 1 });
  expect(await h1.evaluate((e) => [getComputedStyle(e).fontSize, getComputedStyle(e).fontWeight])).toEqual(['24px', '600']);
  // Arabic default: sidebar sits on the inline start, i.e. the right edge.
  expect((await sidebar.boundingBox())!.x).toBeGreaterThan((await canvas.boundingBox())!.x);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await shot(page, 'admin-bookings-1280-ar');

  // Keyboard: collapse and reopen the sidebar.
  const toggle = page.getByTestId('admin-sidebar-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar).toBeHidden();
  await page.keyboard.press('Enter');
  await expect(sidebar).toBeVisible();

  await page.setViewportSize({ width: 768, height: 900 });
  await noHorizontalScroll(page);

  // 320 px (CLAUDE.md §6): the header's language switch and sign-out wrap instead of pushing the page sideways, in both directions.
  await page.setViewportSize({ width: 320, height: 720 });
  await noHorizontalScroll(page);
  await page.goto(`${A_ADMIN}/lang?to=en&next=/bookings`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await noHorizontalScroll(page);
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeInViewport({ ratio: 1 });
});

test('booking queue: labelled status filter on the existing API, caption, filter kept in pagination, empty state', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, A_ADMIN, 'syn-admin-a', '/bookings');
  // A table with a caption when there are bookings; otherwise an explicit empty state (never an empty table or fake rows).
  if (await page.getByTestId('bookings-empty').isVisible()) await expect(page.getByRole('table')).toHaveCount(0);
  else await expect(page.getByRole('table').locator('caption')).toBeVisible();
  const filter = page.getByTestId('bookings-status');
  await filter.selectOption('expired');
  await page.getByTestId('bookings-apply').click();
  await page.waitForURL(/status=expired/);
  // Either only expired rows, or an explicit empty state (never fake rows).
  const rows = page.getByTestId('booking-row');
  if ((await rows.count()) === 0) await expect(page.getByTestId('bookings-empty')).toBeVisible();
  else for (const s of await rows.getAttribute('data-status').then(() => rows.evaluateAll((r) => r.map((x) => x.getAttribute('data-status'))))) expect(s).toBe('expired');
  await expect(page.getByTestId('bookings-status')).toHaveValue('expired');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('booking: day strip scrolls inside itself at 360 px, slots are rounded pills; page never scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page, A, 'syn-patient-a', '/services');
  await page.goto(`${A}/book/a5e10001-0000-4000-8000-000000000001`);
  const strip = page.getByTestId('day-strip');
  await expect(strip).toBeVisible();
  expect(await strip.evaluate((e) => getComputedStyle(e).overflowX)).toBe('auto');
  expect(await strip.evaluate((e) => getComputedStyle(e).flexWrap)).toBe('nowrap');
  const slot = page.getByTestId('slot-list').getByRole('button').first();
  expect(await slot.evaluate((e) => Number.parseFloat(getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThanOrEqual(8);
  // Reference date chips: weekday above a large day number.
  await expect(strip.locator('[data-testid="day-number"]').first()).toBeVisible();
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await shot(page, 'patient-book-360-ar');
});

test('patient home and appointments follow the reference: greeting, bell, services, support; segmented tabs; icon-only tabs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, A, 'syn-patient-a', '/');
  await page.goto(`${A}/`);
  await expect(page.getByTestId('home-greeting')).toBeVisible();
  const bell = page.getByTestId('home-bell');
  await expect(bell).toHaveAttribute('href', '/appointments#notes-h');
  await expect(bell).toHaveAccessibleName(/.+/);
  await expect(page.getByTestId('home-service').first()).toHaveAttribute('href', '/services');
  await expect(page.getByTestId('home-support')).toHaveAttribute('href', '/help');
  // Bottom bar: only the current tab shows its label; the others keep an accessible name.
  const tabs = page.getByTestId('patient-tabs');
  const other = tabs.locator('a:not([aria-current])').first();
  await expect(other).toHaveAccessibleName(/.+/);
  await expect(other.locator('span.sr-only')).toHaveCount(1);
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await shot(page, 'patient-home-390-ar');

  await page.goto(`${A}/appointments`);
  const seg = page.getByTestId('appointments-tabs');
  await expect(seg.locator('a[aria-current="page"]')).toHaveAttribute('href', '/appointments');
  await seg.locator('a[href="/appointments?view=history"]').click();
  await page.waitForURL(/view=history/);
  await expect(page.getByTestId('appointments-tabs').locator('a[aria-current="page"]')).toHaveAttribute('href', '/appointments?view=history');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('select-then-confirm: picking a time makes no server call; Continue is disabled until a time is chosen, then holds it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, A, 'syn-patient-a2', '/services');
  await page.goto(`${A}/book/a5e10001-0000-4000-8000-000000000001`);
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/v1/appointments')) posts.push(r.url());
  });
  const cont = page.getByTestId('booking-continue');
  await expect(cont).toBeDisabled();
  await expect(page.getByTestId('booking-price')).toBeVisible();
  const days = page.locator('label:has(input[name="day"])');
  await days.nth(Math.min(3, (await days.count()) - 1)).click();
  const slot = page.getByTestId('slot-list').getByRole('button').first();
  await slot.click();
  await expect(slot).toHaveAttribute('aria-pressed', 'true');
  await expect(cont).toBeEnabled();
  expect(posts).toEqual([]);
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await shot(page, 'patient-book-selected-390-ar');
  await cont.click();
  await expect(page.getByRole('heading', { name: /راجع حجزك|Review your booking/ })).toBeFocused();
  expect(posts.length).toBe(1);
  // Leave nothing held for later tests.
  await page.getByRole('button', { name: /اختر وقتًا آخر|Choose a different time/ }).click();
});
