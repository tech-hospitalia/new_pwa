/** F06 / AT12 in the browser: clinician drafts, signs, shares a note and an addendum; the patient sees only what was shared. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A, A_PROVIDER, checkedInBooking as freeCheckedInBooking, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const NOTE = 'Synthetic E2E note: mild headache, advised fluids and rest.';
const ADDENDUM = 'Synthetic E2E addendum: follow-up in one week.';

/** A checked-in synthetic booking for Synthetic Patient-A with Dr. Synthetic Ahmed, starting a few minutes ago (shows on today's schedule). */
async function checkedInBooking(offsetMinutes = 0): Promise<string> {
  const c = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await c.connect();
  try {
    return await freeCheckedInBooking(c, offsetMinutes - 5);
  } finally {
    await c.end();
  }
}

test('clinician drafts, signs and shares a note and an addendum; the patient sees only shared content (EN + AR)', async ({ browser }) => {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const id = await checkedInBooking();
  // One browser context per person, each signing in once (keeps the suite under the sign-in rate limit).
  const patient = await (await browser.newContext()).newPage();
  const page = await (await browser.newContext()).newPage();

  await signIn(patient, A, 'syn-patient-a', '/appointments');
  await patient.goto(`${A}/lang?to=en&next=/appointments/${id}`);
  await expect(patient.getByTestId('visit-summary')).toHaveCount(0);

  await signIn(page, A_PROVIDER, 'syn-provider-a', '/');
  await page.goto(`${A_PROVIDER}/lang?to=en&next=/`);
  await page.locator(`a[href="/appointments/${id}"]`).click();
  await page.waitForURL(`${A_PROVIDER}/appointments/${id}`);
  await expect(page.getByRole('heading', { name: 'Visit note' })).toBeVisible();
  expect(page.url()).not.toContain('headache');

  await page.getByLabel('Clinical note').fill(NOTE);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

  await page.getByRole('button', { name: 'Sign note' }).click();
  // The confirmation receives focus (keyboard and screen-reader users land on the decision).
  await expect(page.getByRole('button', { name: 'Sign now' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('encounter-note')).toHaveText(NOTE);
  await expect(page.getByLabel('Clinical note')).toHaveCount(0); // no longer editable

  await page.getByRole('button', { name: 'Share with patient' }).click();
  await page.getByRole('button', { name: 'Share now' }).click();
  await expect(page.getByTestId('encounter-release-state')).toContainText('Shared with patient');

  await page.getByLabel('New addendum').fill(ADDENDUM);
  await page.getByRole('button', { name: 'Add addendum' }).click();
  await expect(page.getByTestId('addenda')).toContainText(ADDENDUM);

  // Patient: shared note visible; addendum not yet shared.
  await patient.goto(`${A}/appointments/${id}`);
  await expect(patient.getByTestId('visit-summary')).toContainText(NOTE);
  await expect(patient.getByTestId('visit-summary')).not.toContainText(ADDENDUM);

  await page.goto(`${A_PROVIDER}/appointments/${id}`);
  await page.getByRole('button', { name: 'Share addendum' }).click();
  await expect(page.getByRole('button', { name: 'Share addendum' })).toHaveCount(0);

  // Arabic RTL on the provider host.
  await page.goto(`${A_PROVIDER}/lang?to=ar&next=/appointments/${id}`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'ملاحظة الزيارة' })).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

  await patient.goto(`${A}/lang?to=ar&next=/appointments/${id}`);
  await expect(patient.locator('html')).toHaveAttribute('dir', 'rtl');
  const summary = patient.getByTestId('visit-summary');
  await expect(summary).toContainText('ملخص الزيارة');
  await expect(summary).toContainText(ADDENDUM);
  expect((await new AxeBuilder({ page: patient }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await patient.context().close();
  await page.context().close();
});

test('W-1: after a draft is saved, saving again is offered only once the saved version has loaded, and then succeeds', async ({ page }) => {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const id = await checkedInBooking(70); // its own time, apart from the other test's booking
  await signIn(page, A_PROVIDER, 'syn-provider-a', `/appointments/${id}`);
  await page.goto(`${A_PROVIDER}/lang?to=en&next=/appointments/${id}`);
  const note = page.getByLabel('Clinical note');
  const save = page.getByRole('button', { name: 'Save draft' });
  // Hold the refresh that brings the saved draft (and its version), as on a slow connection.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route(`**/appointments/${id}**`, async (route) => {
    if (route.request().headers()['rsc']) await gate;
    await route.continue();
  });
  await note.fill('Synthetic W-1 note, first save.');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
  await expect(save).toBeDisabled();
  release(); // later requests pass straight through the released gate
  await expect(save).toBeEnabled();
  await note.fill('Synthetic W-1 note, second save.');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved.' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
});
