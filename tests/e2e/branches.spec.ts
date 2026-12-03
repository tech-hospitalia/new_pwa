/**
 * D-22 branch/clinic model, slice 2 (UI). Synthetic tenant A: "Main clinic" (default) and "North branch (synthetic)" where
 * Dr. Synthetic Sara works. Mutations are limited to synthetic rows this spec creates and removes.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A, A_ADMIN, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const TENANT_A = '0a0a0a0a-0000-4000-8000-00000000000a';
const NORTH = 'a8b00002-0000-4000-8000-000000000002';
const CONSULT = 'a5e10001-0000-4000-8000-000000000001';

async function db<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const c = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

test('patient chooses a branch: only that branch’s times are offered, and the review names the branch', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a2', '/services');
  await page.goto(`${A}/lang?to=en&next=/book/${CONSULT}`);
  const branch = page.getByLabel('Branch', { exact: true });
  await expect(branch.locator('option')).toHaveText(['All branches', 'Main clinic', 'North branch (synthetic)']);
  await branch.selectOption({ label: 'North branch (synthetic)' });
  // Only Dr. Sara works at the North branch, so the clinician list narrows too.
  await expect(page.getByLabel('Clinician').locator('option')).toHaveText(['Any available clinician', 'Dr. Synthetic Sara']);
  // QA-27: not today. A slot is offered only while it starts more than 30 minutes ahead and the hold re-checks that, so today's
  // first slot can expire between listing and holding when a run crosses a :00/:30 cutoff. The next listed day cannot.
  await page.locator('label:has(input[name="day"])').nth(1).click();
  await page.getByTestId('slot-list').getByRole('button').first().click();
  await page.getByTestId('booking-continue').click();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toBeVisible();
  await expect(page.getByTestId('review-branch')).toHaveText('North branch (synthetic)');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: 'Choose a different time' }).click(); // release the hold
});

test('admin manages branches and assigns working hours to a branch', async ({ page }) => {
  const tag = Date.now().toString(36);
  const provider = await db(async (c) => {
    const p = await c.query<{ id: string }>(
      `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status) VALUES ($1, 'د. فروع واجهة', $2, 'approved') RETURNING id`,
      [TENANT_A, `Dr. Branch UI ${tag}`],
    );
    return p.rows[0]!.id;
  });
  try {
    await signIn(page, A_ADMIN, 'syn-admin-a', '/branches');
    await page.goto(`${A_ADMIN}/lang?to=en&next=/branches`);
    await expect(page.getByRole('heading', { level: 1, name: 'Branches' })).toBeVisible();
    await expect(page.getByTestId('admin-sidebar').locator('a[aria-current="page"]')).toHaveAttribute('href', '/branches');
    const rows = page.getByTestId('branch-row');
    await expect(rows.filter({ hasText: 'Main clinic' })).toContainText('Default');
    await expect(rows.filter({ hasText: 'North branch (synthetic)' })).toContainText('Active');

    await page.getByLabel('Code').fill(`e2e-${tag}`);
    await page.getByLabel('Name (Arabic)').fill('فرع اختبار');
    await page.getByLabel('Name (English)').fill(`E2E branch ${tag}`);
    await page.getByRole('button', { name: 'Add branch' }).click();
    const mine = rows.filter({ hasText: `E2E branch ${tag}` });
    await expect(mine).toContainText('Active');
    await mine.getByRole('button', { name: /Deactivate/ }).click();
    await expect(mine).toContainText('Inactive');
    // The default branch offers no deactivation.
    await expect(rows.filter({ hasText: 'Main clinic' }).getByRole('button', { name: /Deactivate/ })).toHaveCount(0);
    expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

    // Working hours: a day's period is assigned to a branch.
    await page.goto(`${A_ADMIN}/providers`);
    const card = page.locator('li', { hasText: `Dr. Branch UI ${tag}` });
    await card.locator('summary', { hasText: 'Working hours' }).click();
    await card.getByLabel('Sunday', { exact: true }).check();
    await card.getByLabel('Sunday branch').selectOption({ label: 'North branch (synthetic)' });
    const saved = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith(`/api/v1/admin/providers/${provider}/availability`));
    await card.getByRole('button', { name: 'Save working hours' }).click();
    expect((await saved).postDataJSON()).toMatchObject({ rules: [{ weekday: 0, branchId: NORTH }] });
    await expect(card.getByRole('status')).toContainText('Working hours saved.');
  } finally {
    await db(async (c) => {
      await c.query(`DELETE FROM app.availability_rules WHERE provider_id = $1`, [provider]);
      await c.query(`DELETE FROM app.providers WHERE id = $1`, [provider]);
      await c.query(`DELETE FROM app.branches WHERE code LIKE 'e2e-%'`);
    });
  }
});
