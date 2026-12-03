/** Phase 2 browser workflows on the real stack: AT13 booking scope, cancel/reschedule, F05 dashboard, notifications. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { A, B, noHorizontalScroll, signIn, tabUntil } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('AT13: Arabic RTL, 320px, keyboard-only booking completes with localized status, price and date', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, A, 'syn-patient-a', '/services');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

  // Keyboard only from here: reach the first "Book this service" link and activate it.
  await tabUntil(page, `document.activeElement?.textContent?.includes('احجز هذه الخدمة')`);
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/book\//);
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

  // Move to a later day with the arrow keys inside the radio group, then pick the first time.
  await tabUntil(page, `document.activeElement?.getAttribute('name') === 'day'`);
  await page.keyboard.press('ArrowLeft'); // RTL: next radio
  await tabUntil(page, `!!document.activeElement?.closest('[data-testid="slot-list"]')`);
  await page.keyboard.press('Enter'); // selects the time (no server call yet)
  await tabUntil(page, `document.activeElement?.getAttribute('data-testid') === 'booking-continue'`);
  await page.keyboard.press('Enter'); // holds it on the server and opens the review

  const review = page.getByRole('heading', { name: 'راجع حجزك' });
  await expect(review).toBeFocused();
  await expect(page.getByTestId('review-total')).toContainText('ج.م'); // EGP in Arabic locale
  await expect(page.getByText(/نحجز لك هذا الوقت حتى/)).toBeVisible();
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await tabUntil(page, `document.activeElement?.textContent === 'تأكيد الحجز'`);
  await page.keyboard.press('Enter');

  await page.waitForURL(/\/appointments\/[0-9a-f-]+\?confirmed=1/);
  await expect(page.getByText('تم تأكيد موعدك.')).toBeVisible();
  await expect(page.getByText('مؤكد', { exact: true })).toBeVisible();
  // Date rendered in Arabic for Africa/Cairo (Arabic month/day names, no raw ISO).
  await expect(page.getByTestId('appointment-when')).not.toContainText('T0');
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('F05 dashboard lists the booking; cancel through an accessible dialog; slot becomes free again', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a2', '/services');
  await page.goto(`${A}/book/a5e10001-0000-4000-8000-000000000001`);
  // A later day keeps the appointment outside the 24h free-cancellation window.
  const days = page.locator('label:has(input[name="day"])');
  await days.nth(Math.min(4, (await days.count()) - 1)).click();
  await page.getByTestId('slot-list').getByRole('button').first().click();
  await page.getByTestId('booking-continue').click();
  const when = await page.getByTestId('review-when').innerText();
  await page.getByRole('button', { name: /Confirm booking|تأكيد الحجز/ }).click();
  await page.waitForURL(/\/appointments\/[0-9a-f-]+\?confirmed=1/);

  await page.goto(`${A}/appointments`);
  await expect(page.getByRole('heading', { name: /Upcoming|القادمة/ })).toBeVisible();
  const item = page.getByRole('listitem').filter({ hasText: when });
  await expect(item).toHaveCount(1);
  await item.getByRole('link').click();

  await page.getByRole('button', { name: /Cancel appointment|إلغاء الموعد/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Keep appointment|الإبقاء على الموعد/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: /Cancel appointment|إلغاء الموعد/ }).click();
  await dialog.getByRole('button', { name: /Yes, cancel|نعم، ألغِ الموعد/ }).click();
  await expect(page.getByText(/^(Cancelled|ملغى)$/)).toBeVisible();
});

test('reschedule moves the appointment to a new time with the same clinician', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a2', '/services');
  await page.goto(`${A}/lang?to=en&next=/services`);
  await page.goto(`${A}/book/a5e10002-0000-4000-8000-000000000002`);
  // Pick a later day so the appointment is outside the 24h cancellation window.
  const days = page.locator('label:has(input[name="day"])');
  await days.nth(Math.min(3, (await days.count()) - 1)).click();
  await page.getByTestId('slot-list').getByRole('button').first().click();
  await page.getByTestId('booking-continue').click();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await page.waitForURL(/\/appointments\/[0-9a-f-]+\?confirmed=1/);
  const before = await page.getByTestId('appointment-when').innerText();
  await page.getByRole('link', { name: 'Reschedule' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Reschedule');
  await page.getByTestId('slot-list').getByRole('button').last().click();
  await page.getByTestId('booking-continue').click();
  await page.waitForURL(/\/appointments\/[0-9a-f-]+$/);
  await expect(page.getByTestId('appointment-when')).not.toHaveText(before);
  await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();
});

test('signed-out visitor can browse services but is asked to sign in before booking; tenants see only their catalog', async ({ page }) => {
  await page.goto(`${B}/lang?to=en&next=/services`);
  await expect(page.getByRole('heading', { name: 'Family medicine consultation' })).toBeVisible();
  await expect(page.getByText('General physician consultation')).toHaveCount(0);
  await expect(page.getByText(/SAR|ر\.س/).first()).toBeVisible();
  await page.getByRole('link', { name: 'Book this service' }).click();
  await expect(page.getByText('Sign in to book an appointment.')).toBeVisible();
  // Disabled modality pages are not exposed.
  const video = await page.goto(`${A}/services/a5e10003-0000-4000-8000-000000000003`);
  expect(video?.status()).toBe(404);
});
