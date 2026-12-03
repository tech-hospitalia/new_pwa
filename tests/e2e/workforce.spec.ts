/** F08 admin console and F06 provider schedule on their own verified hosts; cross-surface isolation. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { A, A_ADMIN, A_PROVIDER, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('admin creates a service on the admin host; patients see it on the patient host', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/services');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/services`);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  const code = `e2e-${Date.now().toString(36)}`;
  await page.getByLabel('Code').fill(code);
  await page.getByLabel('Name (Arabic)').fill('خدمة تجريبية شاملة');
  await page.getByLabel('Name (English)').fill('E2E Wellness Check');
  await page.getByLabel('Price (minor units)').fill('42000');
  await page.getByLabel('Dr. Synthetic Sara').check();
  await page.getByRole('button', { name: 'Create service' }).click();
  // Wait for this run's unique code (the name may already exist from an earlier run), i.e. for the post-create reload.
  await expect(page.getByTestId('admin-services')).toContainText(code);

  await page.goto(`${A}/lang?to=en&next=/services`);
  await expect(page.getByRole('heading', { name: 'E2E Wellness Check' })).toBeVisible();
});

test('admin dashboard, bookings and roles pages render and pass automated a11y checks', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/');
  await expect(page.getByTestId('admin.metrics.services')).toBeVisible();
  for (const path of ['/', '/bookings', '/roles', '/providers']) {
    await page.goto(`${A_ADMIN}${path}`);
    expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => `${path}:${v.id}`)).toEqual([]);
  }
});

test('patient session is not valid on the admin host; patient account is told it is not an admin', async ({ page, context }) => {
  await signIn(page, A, 'syn-patient-a', '/profile');
  // Admin API does not exist on the patient host.
  expect(await page.evaluate(async () => (await fetch('/api/v1/admin/metrics')).status)).toBe(404);
  // The browser does not present the patient session on the admin host (and the API would reject it: surface-bound).
  await page.goto(`${A_ADMIN}/`);
  expect(await page.evaluate(async () => (await fetch('/api/v1/me')).status)).toBe(401);
  void context;
  await signIn(page, A_ADMIN, 'syn-patient-a', '/');
  await expect(page.getByText(/This console is for tenant administrators|هذه الواجهة مخصصة لمسؤولي المستأجر/)).toBeVisible();
});

test('provider sees a patient booking on the provider host', async ({ page }) => {
  // Patient books with Dr. Synthetic Ahmed (the clinician with a login).
  await signIn(page, A, 'syn-patient-a', '/services');
  await page.goto(`${A}/lang?to=en&next=/services`);
  await page.goto(`${A}/book/a5e10001-0000-4000-8000-000000000001`);
  await page.getByLabel('Clinician').selectOption({ label: 'Dr. Synthetic Ahmed' });
  // QA-27: not today. A slot is offered only while it starts more than 30 minutes ahead and the hold re-checks that, so today's
  // first slot can expire between listing and holding when a run crosses a :00/:30 cutoff. The next listed day cannot.
  await page.locator('label:has(input[name="day"])').nth(1).click();
  await page.getByTestId('slot-list').getByRole('button').first().click();
  await page.getByTestId('booking-continue').click();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await page.waitForURL(/\/appointments\/[0-9a-f-]+\?confirmed=1/);

  await signIn(page, A_PROVIDER, 'syn-provider-a', '/');
  await page.goto(`${A_PROVIDER}/lang?to=en&next=/`);
  await expect(page.getByTestId('schedule').first()).toContainText('Synthetic Patient-A');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('admin onboards a synthetic clinician: profile → credential → verification → approved', async ({ page }) => {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await c.connect();
  const userId = crypto.randomUUID();
  const name = `Dr. E2E ${userId.slice(0, 6)}`;
  try {
    await c.query(`INSERT INTO app.users (id, idp_issuer, idp_subject) VALUES ($1, 'e2e-local', $2)`, [userId, `e2e-onb-${userId}`]);
    await c.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ('0a0a0a0a-0000-4000-8000-00000000000a', $1, 'provider')`, [userId]);
  } finally {
    await c.end();
  }
  await signIn(page, A_ADMIN, 'syn-admin-a', '/providers');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/providers`);
  await page.getByLabel('Member', { exact: true }).selectOption(userId);
  await page.getByLabel('Display name (Arabic)').fill('د. تسجيل تجريبي');
  await page.getByLabel('Display name (English)').fill(name);
  await page.getByLabel('Specialty (Arabic)').fill('طب عام');
  await page.getByLabel('Specialty (English)').fill('General practice');
  await page.getByRole('button', { name: 'Create clinician profile' }).click();
  const card = page.locator('li', { hasText: name });
  await expect(card).toContainText('Pending');
  await card.locator('summary', { hasText: 'Add credential' }).click();
  await card.getByLabel('Licence number').fill('SYN-E2E-001');
  await card.getByLabel('Issuing authority').fill('Synthetic Medical Council');
  await card.getByLabel('Valid from').fill('2025-01-01');
  await card.getByLabel('Valid until').fill('2030-12-31');
  await card.getByRole('button', { name: 'Add credential' }).click();
  await expect(card).toContainText('SYN-E2E-001');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await card.getByRole('button', { name: /^Verify/ }).click();
  // W-4: verifying a credential asks first (a verified medical licence allows release acceptance).
  await card.getByRole('button', { name: 'Yes, verify' }).click();
  await expect(card).toContainText('Approved');
});
