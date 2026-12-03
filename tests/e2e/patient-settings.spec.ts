/** F09 preferences (and F10 privacy tools) on the patient profile, in Arabic RTL with automated a11y checks. One sign-in. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { A, A_ADMIN, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('patient changes notification choices (Arabic RTL); choices persist after reload', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a', '/profile');
  await page.goto(`${A}/lang?to=ar&next=/profile`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const reminders = page.getByLabel('ذكّرني قبل الموعد بـ10 دقائق');
  const email = page.getByLabel('راسلني بالبريد بشأن مواعيدي');
  const startReminders = await reminders.isChecked();
  await reminders.setChecked(!startReminders);
  await email.setChecked(true);
  await page.getByRole('button', { name: 'حفظ خيارات الإشعارات' }).click();
  await expect(page.getByTestId('prefs-status')).toContainText('تم حفظ اختياراتك');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.reload();
  await expect(reminders).toBeChecked({ checked: !startReminders });
  await expect(email).toBeChecked();
  // Restore defaults for other suites.
  await reminders.setChecked(true);
  await email.setChecked(false);
  await page.getByRole('button', { name: 'حفظ خيارات الإشعارات' }).click();
  await expect(page.getByTestId('prefs-status')).toContainText('تم حفظ اختياراتك');
});

test('patient downloads own data and files a deletion request; admin acknowledges and closes it', async ({ page, browser }) => {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await c.connect();
  await c.query(`DELETE FROM app.privacy_requests WHERE user_id = 'aaaa0001-0000-4000-8000-000000000001'`);
  await c.end();

  await signIn(page, A, 'syn-patient-a', '/profile');
  await page.goto(`${A}/lang?to=en&next=/profile`);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download my data' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^my-data-\d{4}-\d{2}-\d{2}\.json$/);
  const body = JSON.parse(await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8'));
  expect(body.profile.givenName).toBeTruthy();
  expect(JSON.stringify(body)).not.toMatch(/Patient-A2|token/);

  await page.getByRole('button', { name: 'Request deletion of my data' }).click();
  await expect(page.getByRole('button', { name: 'Send request' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('privacy-status')).toContainText('Deletion request received');
  await expect(page.getByRole('button', { name: 'Request deletion of my data' })).toHaveCount(0);

  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, A_ADMIN, 'syn-admin-a', '/privacy-requests');
  await admin.goto(`${A_ADMIN}/lang?to=en&next=/privacy-requests`);
  const row = admin.getByTestId('admin-privacy').locator('li', { hasText: /Synthetic Patient-A(?!2)/ });
  await row.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(row).toContainText('Deletion request in review');
  expect((await new AxeBuilder({ page: admin }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await row.getByRole('button', { name: 'Close request' }).click();
  await expect(row).toContainText('Deletion request closed');
  await admin.context().close();

  await page.reload();
  await expect(page.getByTestId('privacy-status')).toContainText('Completed; some records kept as required by law');
});
