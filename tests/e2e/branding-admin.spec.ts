/** F01 in the browser: draft → preview + contrast → publish (visible on the patient host) → rollback. One sign-in. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { A, A_ADMIN, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('admin publishes a branding change that patients see immediately, then restores the previous version', async ({ page, browser }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/branding');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/branding`);
  const startDraft = page.getByRole('button', { name: 'Start a draft from the published version' });
  if (await startDraft.isVisible()) await startDraft.click();
  await page.getByLabel('Name (English)').fill('Hospitalia E2E Rebrand');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByTestId('config-contrast')).toContainText('Draft saved.');
  await expect(page.getByTestId('config-preview')).toContainText('Hospitalia E2E Rebrand');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

  // Unpublished: patients still see the old name.
  const patient = await (await browser.newContext()).newPage();
  await patient.goto(`${A}/lang?to=en&next=/`);
  await expect(patient.locator('header')).not.toContainText('Hospitalia E2E Rebrand');

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Publish now' })).toBeFocused();
  const published = page.waitForResponse((r) => r.url().endsWith('/publish') && r.request().method() === 'POST');
  await page.keyboard.press('Enter');
  expect((await published).status()).toBe(200);
  await expect(page.getByTestId('config-history').locator('li').first()).toContainText('Hospitalia E2E Rebrand');
  await patient.reload();
  await expect(patient.locator('header')).toContainText('Hospitalia E2E Rebrand');

  // Restore the version that was published before (first archived entry in the history).
  const restored = page.waitForResponse((r) => r.url().endsWith('/rollback') && r.request().method() === 'POST');
  await page.getByTestId('config-history').getByRole('button', { name: 'Restore this version' }).first().click();
  expect((await restored).status()).toBe(200);
  await expect(page.getByTestId('config-history').locator('li').first()).toContainText('Published');
  await patient.reload();
  await expect(patient.locator('header')).not.toContainText('Hospitalia E2E Rebrand');
  await patient.context().close();
});

test('admin claims a domain, sees the TXT record once, and an unverified domain stays pending', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/domains');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/domains`);
  const host = `e2e-${Date.now().toString(36)}.example.test`;
  await page.getByLabel('Hostname').fill(host);
  await page.getByLabel('Used for').selectOption('patient');
  await page.getByRole('button', { name: 'Add domain' }).click();
  await expect(page.getByTestId('domain-txt')).toContainText(`_hl-verify.${host}`);
  await expect(page.getByTestId('domain-txt')).toContainText(/hl-verify=[A-Za-z0-9_-]{43}/);
  const row = page.getByTestId('admin-domains').locator('li', { hasText: host });
  await expect(row).toContainText('Pending verification');
  // `.test` names never resolve, so the check cannot pass: the domain stays pending.
  await row.getByRole('button', { name: 'Check' }).click();
  await expect(row).toContainText('The record was not found yet');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.reload();
  await expect(page.getByText(/hl-verify=/)).toHaveCount(0); // shown only once
});
