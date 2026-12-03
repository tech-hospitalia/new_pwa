/**
 * Patient flow foundation (docs/superpowers/plans/2026-12-01-patient-flow-foundation.md): booking states that were
 * missing on the web renderer. Synthetic tenant A and synthetic patient only.
 */
import { expect, test } from '@playwright/test';
import { A, signIn } from './helpers';

const CONSULT = 'a5e10001-0000-4000-8000-000000000001';

test('booking: offline blocks new actions; confirm shows a pending status and no success until the server confirms', async ({ page, context }) => {
  await signIn(page, A, 'syn-patient-a', '/services');
  await page.goto(`${A}/book/${CONSULT}`);
  const days = page.locator('label:has(input[name="day"])');
  await days.nth(Math.min(2, (await days.count()) - 1)).click();
  const firstSlot = page.getByTestId('slot-list').getByRole('button').first();
  await expect(firstSlot).toBeEnabled();

  // Offline: the shell announces it (existing); the booking flow must not start a new intent it cannot complete.
  await context.setOffline(true);
  await expect(page.getByText(/You are offline|أنت غير متصل/)).toBeVisible();
  await expect(firstSlot).toBeDisabled();
  await context.setOffline(false);
  await expect(firstSlot).toBeEnabled();

  await firstSlot.click();
  await page.getByTestId('booking-continue').click();
  const confirm = page.getByRole('button', { name: /Confirm booking|تأكيد الحجز/ });
  await expect(confirm).toBeEnabled();

  // Slow server: a pending status is announced, actions are disabled, and nothing claims success yet.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route('**/api/v1/appointments/*/confirm', async (route) => {
    await gate;
    await route.continue();
  });
  await confirm.click();
  await expect(page.getByRole('status').filter({ hasText: /Confirming your booking|جارٍ تأكيد حجزك/ })).toBeVisible();
  await expect(confirm).toBeDisabled();
  await expect(page.getByText(/Your appointment is confirmed|تم تأكيد موعدك/)).toHaveCount(0);
  release();
  await page.waitForURL(/\/appointments\/[0-9a-f-]+\?confirmed=1/);
  await expect(page.getByText(/Your appointment is confirmed|تم تأكيد موعدك/)).toBeVisible();
});
