/**
 * D-23 / D-34 / D-35 patient search screens. Synthetic patients are created here with a per-run tag and removed afterwards.
 * Admins search the whole tenant; clinicians only patients they have a booking with. A searched name must never appear in a URL.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { A_ADMIN, A_PROVIDER, noHorizontalScroll, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const TENANT_A = '0a0a0a0a-0000-4000-8000-00000000000a';
const DR_AHMED = 'a9d00001-0000-4000-8000-000000000001'; // syn-provider-a
const DR_SARA = 'a9d00002-0000-4000-8000-000000000002';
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

const tag = Date.now().toString(36);
const made = { users: [] as string[], patients: [] as string[], bookings: [] as string[] };

/** A synthetic patient with a past completed booking with one clinician (their care relationship). */
async function patient(c: pg.Client, given: string, family: string, providerId: string, offset: number) {
  const u = await c.query<{ id: string }>(`INSERT INTO app.users (idp_issuer, idp_subject) VALUES ('e2e-local', $1) RETURNING id`, [`e2e-search-${tag}-${offset}`]);
  made.users.push(u.rows[0]!.id);
  const p = await c.query<{ id: string }>(`INSERT INTO app.patients (tenant_id, user_id, given_name, family_name) VALUES ($1,$2,$3,$4) RETURNING id`, [
    TENANT_A,
    u.rows[0]!.id,
    given,
    family,
  ]);
  made.patients.push(p.rows[0]!.id);
  // Far in the past and spread by run tag and offset, so it never overlaps another booking of the same clinician.
  const b = await c.query<{ id: string }>(
    `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency, cancellation_hours, created_by)
     VALUES ($1,$2,$3,$4, now() - make_interval(days => 500, mins => $5), now() - make_interval(days => 500, mins => $5 - 30), 'completed', 0, 0, 'EGP', 24, $6) RETURNING id`,
    [TENANT_A, p.rows[0]!.id, providerId, CONSULT, (Number.parseInt(tag.slice(-3), 36) % 1000) * 60 + offset * 45, u.rows[0]!.id],
  );
  made.bookings.push(b.rows[0]!.id);
}

const given = `Zara${tag}`;
const arabicGiven = `ليلى${tag}`;

test.beforeAll(async () => {
  await db(async (c) => {
    await patient(c, given, 'Ahmed-Patient', DR_AHMED, 1);
    await patient(c, given, 'Sara-Patient', DR_SARA, 2);
    await patient(c, arabicGiven, 'التجريبية', DR_AHMED, 3);
  });
});
test.afterAll(async () => {
  await db(async (c) => {
    await c.query(`DELETE FROM app.bookings WHERE id = ANY($1::uuid[])`, [made.bookings]);
    await c.query(`DELETE FROM app.patients WHERE id = ANY($1::uuid[])`, [made.patients]);
    await c.query(`DELETE FROM app.users WHERE id = ANY($1::uuid[])`, [made.users]);
  });
});

/** Records every request URL so the test can prove a searched name never travels in one. */
function urlLog(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (r) => urls.push(decodeURIComponent(r.url())));
  return urls;
}

test('a tenant admin finds patients by name across the tenant, and the name never appears in a URL', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/patients');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/patients`);
  const urls = urlLog(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Find a patient' })).toBeVisible();
  await expect(page.getByTestId('admin-sidebar').locator('a[aria-current="page"]')).toHaveAttribute('href', '/patients');
  await page.getByLabel('Patient name').fill(given.toLowerCase());
  await page.getByRole('button', { name: 'Search' }).click();
  const results = page.getByTestId('patient-result');
  await expect(results).toHaveText([`${given} Ahmed-Patient`, `${given} Sara-Patient`]);
  await expect(page.getByRole('status')).toHaveText('2 patients found');
  expect(page.url()).toBe(`${A_ADMIN}/patients`);
  expect(urls.filter((u) => u.toLowerCase().includes(given.toLowerCase()))).toEqual([]);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

  await page.getByLabel('Patient name').fill(`nobody${tag}`);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('status')).toHaveText('No patients match this name.');
  await expect(results).toHaveCount(0);
});

test('a clinician sees only their own patients', async ({ page }) => {
  await signIn(page, A_PROVIDER, 'syn-provider-a', '/patients');
  await page.goto(`${A_PROVIDER}/lang?to=en&next=/patients`);
  await expect(page.getByRole('link', { name: 'My patients' }).first()).toHaveAttribute('aria-current', 'page');
  await page.getByLabel('Patient name').fill(given);
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByTestId('patient-result')).toHaveText([`${given} Ahmed-Patient`]);
  await expect(page.getByRole('status')).toHaveText('1 patient found');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test('Arabic, right-to-left, narrow screen, keyboard only: search works and errors are localised', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signIn(page, A_ADMIN, 'syn-admin-a', '/patients');
  await page.goto(`${A_ADMIN}/lang?to=ar&next=/patients`);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const input = page.getByLabel('اسم المريض');
  await input.focus();
  await page.keyboard.type('ل');
  await page.keyboard.press('Enter');
  const alert = page.getByRole('main').getByRole('alert');
  await expect(alert).toHaveCount(1); // announced once: no nested alert regions
  await expect(alert).toContainText('حرفين على الأقل');
  await expect(input).toBeFocused();
  await input.fill(arabicGiven);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('patient-result')).toHaveText([`${arabicGiven} التجريبية`]);
  await expect(page.getByRole('status')).toHaveText('تم العثور على مريض واحد');
  await noHorizontalScroll(page);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
});
