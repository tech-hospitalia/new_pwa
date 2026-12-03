/**
 * D-24 "Licence and release" screen (plan: docs/superpowers/plans/2026-12-02-release-acceptance.md, task 3).
 * Release under review: e2e-1.0.0+local (playwright.config.ts). Acceptance is append-only, so the accepting test runs last;
 * the global setup clears acceptances in hl_test before each run.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A_ADMIN, noHorizontalScroll, signIn, startSignIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const SUPERVISOR = 'aaaa0005-0000-4000-8000-000000000005';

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

test('a tenant admin sees the release and its blockers read-only, and cannot accept it', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/release');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/release`);
  await expect(page.getByRole('heading', { level: 1, name: 'Licence and release' })).toBeVisible();
  await expect(page.getByTestId('admin-sidebar').locator('a[aria-current="page"]')).toHaveAttribute('href', '/release');
  await expect(page.getByTestId('release-id')).toHaveText('e2e-1.0.0+local');
  await expect(page.getByTestId('release-blockers').getByRole('listitem')).toHaveCount(2);
  await expect(page.getByText('Only the clinical owner can accept a release.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept release' })).toHaveCount(0);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('Arabic, 320 px: an older sign-in must be renewed before accepting (step-up), then acceptance is offered', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, A_ADMIN, 'syn-supervisor-a', '/release');
  await db((c) => c.query(`UPDATE app.sessions SET created_at = now() - interval '11 minutes', authenticated_at = now() - interval '11 minutes' WHERE user_id = $1 AND revoked_at IS NULL`, [SUPERVISOR]));
  await page.goto(`${A_ADMIN}/lang?to=ar&next=/release`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1, name: 'الترخيص والإصدار' })).toBeVisible();
  await expect(page.getByTestId('licence-status')).toContainText('موثق');
  await expect(page.getByText('لهذه الخطوة، يرجى تسجيل الدخول مرة أخرى.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'قبول الإصدار' })).toHaveCount(0);
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  // Signing in again (a fresh login at the identity provider) brings the person back with acceptance available.
  await startSignIn(page, () => page.getByRole('link', { name: 'تسجيل الدخول مرة أخرى' }).click());
  await page.locator('input[name="login"]').fill('syn-supervisor-a');
  await page.locator('input[name="password"]').fill('synthetic');
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(`${A_ADMIN}/release`);
  await expect(page.getByRole('button', { name: 'قبول الإصدار' })).toBeVisible();
});

test('W-2: when the release under review changed, the confirmation is cleared and must be given again', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-supervisor-a', '/release');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/release`);
  await page.route('**/api/v1/admin/release/accept', (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":{"code":"RELEASE_MISMATCH","correlationId":"x"}}' }),
  );
  const box = page.getByLabel(/I have reviewed this release and its open blockers/);
  const accept = page.getByRole('button', { name: 'Accept release' });
  await box.check();
  await accept.click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('The release under review has changed');
  await expect(box).not.toBeChecked();
  await expect(accept).toBeDisabled();
  await page.unroute('**/api/v1/admin/release/accept');
});

test('the clinical supervisor accepts the release after confirming the statement; the acceptance is shown and cannot be repeated', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-supervisor-a', '/release');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/release`);
  await expect(page.getByTestId('licence-status')).toContainText('Verified');
  const accept = page.getByRole('button', { name: 'Accept release' });
  await expect(accept).toBeDisabled();
  await page.getByLabel(/I have reviewed this release and its open blockers/).check();
  await expect(accept).toBeEnabled();
  const sent = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/v1/admin/release/accept'));
  await accept.click();
  expect((await sent).postDataJSON()).toEqual({ releaseId: 'e2e-1.0.0+local', statementVersion: 'v1' });
  await expect(page.getByTestId('release-accepted')).toContainText('Accepted');
  await expect(accept).toHaveCount(0);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.reload();
  await expect(page.getByTestId('release-accepted')).toContainText('Accepted');
});
