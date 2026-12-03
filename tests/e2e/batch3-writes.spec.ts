/**
 * Architecture revision batch 3 (ADR-0019): W-15 — the components that wrote and then reloaded the whole page had no busy state, so a
 * second press resent the old version while the first write was in flight; W-4 — irreversible or authority-granting actions ask first.
 * Each W-15 test delays the server's answer and checks the control cannot be used again meanwhile. Synthetic rows only.
 */
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A_ADMIN, A_PROVIDER, freeBooking, holdWrites, signIn } from './helpers';

const TENANT_A = '0a0a0a0a-0000-4000-8000-00000000000a';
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
const tag = () => Date.now().toString(36);

/** A synthetic patient member of tenant A with a distinctive family name (sorts first: "Aa…"). */
async function syntheticPatient(family: string): Promise<{ userId: string; patientId: string }> {
  return db(async (c) => {
    const u = await c.query<{ id: string }>(`INSERT INTO app.users (idp_issuer, idp_subject) VALUES ('e2e-local', $1) RETURNING id`, [`e2e-b3-${family}`]);
    await c.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'patient')`, [TENANT_A, u.rows[0]!.id]);
    const p = await c.query<{ id: string }>(`INSERT INTO app.patients (tenant_id, user_id, given_name, family_name) VALUES ($1, $2, 'Synthetic', $3) RETURNING id`, [TENANT_A, u.rows[0]!.id, family]);
    return { userId: u.rows[0]!.id, patientId: p.rows[0]!.id };
  });
}

async function provider(page: import('@playwright/test').Page) {
  await signIn(page, A_PROVIDER, 'syn-provider-a', '/');
  await page.goto(`${A_PROVIDER}/lang?to=en&next=/`);
}
async function admin(page: import('@playwright/test').Page, path: string) {
  await signIn(page, A_ADMIN, 'syn-admin-a', path);
  await page.goto(`${A_ADMIN}/lang?to=en&next=${path}`);
}

test('W-15 check-in: "Check in" cannot be pressed again while the first one is in flight', async ({ page }) => {
  const family = `Aab3${tag()}`;
  const p = await syntheticPatient(family);
  // Check-in is allowed from 2 h before the start; the schedule lists today (Cairo) onwards.
  await db((c) => freeBooking(c, { fromMinutes: 0, toMinutes: 110, status: 'confirmed', patientId: p.patientId, createdBy: p.userId }));
  await provider(page);
  const row = page.getByTestId('schedule').locator('li', { hasText: family });
  const checkIn = row.getByRole('button', { name: 'Check in' });
  const w = await holdWrites(page, '**/api/v1/provider/appointments/*/check-in', 'POST');
  await checkIn.click();
  await expect.poll(w.sent).toBe(1);
  await expect(checkIn).toBeDisabled();
  w.release();
  await expect(row).toContainText('Checked in');
  expect(w.sent()).toBe(1);
});

test('W-4 no-show: marking an appointment as missed asks first; nothing is sent until confirmed', async ({ page }) => {
  // "Missed" is allowed from 15 min after the start, and the schedule lists today (Cairo): the appointment must have started today.
  const cairo = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
  test.skip(cairo.getHours() * 60 + cairo.getMinutes() < 20, 'between 00:00 and 00:20 Cairo no appointment can be both today and 15 minutes past its start');
  const family = `Aab3${tag()}`;
  const p = await syntheticPatient(family);
  await db((c) => freeBooking(c, { fromMinutes: -6 * 60, toMinutes: -16, todayInCairo: true, status: 'confirmed', patientId: p.patientId, createdBy: p.userId }));
  await provider(page);
  const row = page.getByTestId('schedule').locator('li', { hasText: family });
  const w = await holdWrites(page, '**/api/v1/provider/appointments/*/no-show', 'POST');
  await row.getByRole('button', { name: 'Mark as missed' }).click();
  const confirm = row.getByRole('button', { name: 'Yes, mark as missed' });
  await expect(confirm).toBeFocused();
  await expect(row.getByRole('group')).toContainText('cannot be undone');
  expect(w.sent()).toBe(0);
  await row.getByRole('button', { name: 'Keep appointment' }).click();
  await expect(confirm).toHaveCount(0);
  expect(w.sent()).toBe(0);
  await row.getByRole('button', { name: 'Mark as missed' }).click();
  await confirm.click();
  await expect.poll(w.sent).toBe(1);
  await expect(confirm).toBeDisabled();
  w.release();
  await expect(row).toContainText('Missed');
});

test('W-15 services: "Create service" and "Deactivate" are not offered again while their write is in flight', async ({ page }) => {
  const code = `e2e-b3-${tag()}`;
  await admin(page, '/services');
  await page.getByLabel('Code', { exact: true }).fill(code);
  await page.getByLabel('Name (Arabic)').fill('خدمة اختبار');
  await page.getByLabel('Name (English)').fill(`B3 service ${code}`);
  const create = page.getByRole('button', { name: 'Create service' });
  let w = await holdWrites(page, '**/api/v1/admin/services', 'POST');
  await create.click();
  await expect.poll(w.sent).toBe(1);
  await expect(create).toBeDisabled();
  w.release();
  const row = page.locator('li', { hasText: `B3 service ${code}` });
  await expect(row).toBeVisible();
  expect(w.sent()).toBe(1);
  await page.unrouteAll({ behavior: 'wait' });
  const deactivate = row.getByRole('button', { name: 'Deactivate' });
  w = await holdWrites(page, '**/api/v1/admin/services/*', 'PATCH');
  await deactivate.click();
  await expect.poll(w.sent).toBe(1);
  await expect(deactivate).toBeDisabled();
  w.release();
  await expect(row.getByRole('button', { name: 'Activate' })).toBeVisible();
  expect(w.sent()).toBe(1);
});

test('W-15 roles: "Grant Scheduler" is not offered again while the grant is in flight', async ({ page }) => {
  const family = `Aab3${tag()}`;
  await syntheticPatient(family);
  await admin(page, '/roles');
  const row = page.getByRole('main').locator('li', { hasText: family });
  const grant = row.getByRole('button', { name: 'Grant Scheduler' });
  const w = await holdWrites(page, '**/api/v1/admin/members/*/roles', 'POST');
  await grant.click();
  await expect.poll(w.sent).toBe(1);
  await expect(grant).toBeDisabled();
  w.release();
  await expect(row.getByRole('button', { name: 'Revoke Scheduler' })).toBeVisible();
  expect(w.sent()).toBe(1);
});

test('W-4 + W-15 credential decision: verifying asks first, names the credential, and cannot be sent twice', async ({ page }) => {
  const name = `Dr. B3 ${tag()}`;
  await db(async (c) => {
    const p = await c.query<{ id: string }>(
      `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status) VALUES ($1, 'د. اعتماد', $2, 'pending') RETURNING id`,
      [TENANT_A, name],
    );
    await c.query(
      `INSERT INTO app.provider_credentials (tenant_id, provider_id, credential_type, issuing_authority, reference, valid_from, valid_until, status)
       VALUES ($1, $2, 'medical_license', 'Synthetic Medical Council', 'SYN-B3-001', current_date - 30, DATE '2030-12-31', 'pending')`,
      [TENANT_A, p.rows[0]!.id],
    );
  });
  await admin(page, '/providers');
  const card = page.locator('li', { hasText: name });
  const w = await holdWrites(page, '**/api/v1/admin/providers/*/credentials/*/verify', 'POST');
  await card.getByRole('button', { name: 'Verify credential' }).click();
  const panel = card.getByRole('group', { name: 'Verify credential' });
  await expect(panel).toContainText('Medical licence');
  await expect(panel).toContainText('SYN-B3-001');
  await expect(panel).toContainText('2030');
  const yes = panel.getByRole('button', { name: 'Yes, verify' });
  await expect(yes).toBeFocused();
  expect(w.sent()).toBe(0);
  await yes.click();
  await expect.poll(w.sent).toBe(1);
  await expect(yes).toBeDisabled();
  w.release();
  await expect(card).toContainText('Approved');
  expect(w.sent()).toBe(1);
});

test.afterAll(() =>
  db(async (c) => {
    await c.query(`DELETE FROM app.provider_services WHERE service_id IN (SELECT id FROM app.services WHERE code LIKE 'e2e-b3-%')`);
    await c.query(`DELETE FROM app.services WHERE code LIKE 'e2e-b3-%'`);
  }),
);
