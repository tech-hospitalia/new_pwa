/**
 * W-3/W-12 (ADR-0019 §4): one regression test per write site that refreshed the page outside a transition. Each test holds the
 * refresh that brings the new version (as on a slow connection) and checks that the control which sent the write is not offered
 * again until that version has arrived — the QA-11/QA-16/QA-18 stale-save race — then lets the refresh through and checks the
 * result. Synthetic rows only; rows the tests insert directly are removed again.
 */
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A, A_ADMIN, holdRefresh, signIn } from './helpers';

const TENANT_A = '0a0a0a0a-0000-4000-8000-00000000000a';
const PATIENT_A_USER = 'aaaa0001-0000-4000-8000-000000000001';
const PATIENT_A2_USER = 'aaaa0004-0000-4000-8000-000000000004';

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

async function admin(page: import('@playwright/test').Page, path: string) {
  await signIn(page, A_ADMIN, 'syn-admin-a', path);
  await page.goto(`${A_ADMIN}/lang?to=en&next=${path}`);
}

test.describe('branches', () => {
  test.afterAll(() => db((c) => c.query(`DELETE FROM app.branches WHERE code LIKE 'w3-%'`)));

  test('W-3 branch create: "Add branch" waits for the refreshed list', async ({ page }) => {
    await admin(page, '/branches');
    const t = tag();
    const release = await holdRefresh(page, '**/branches**');
    await page.getByLabel('Code').fill(`w3-${t}`);
    await page.getByLabel('Name (Arabic)').fill('فرع اختبار');
    await page.getByLabel('Name (English)').fill(`W3 branch ${t}`);
    const add = page.getByRole('button', { name: 'Add branch' });
    await add.click();
    await expect(page.getByLabel('Code')).toHaveValue(''); // the write succeeded
    await expect(add).toBeDisabled();
    release();
    await expect(page.getByTestId('branch-row').filter({ hasText: `W3 branch ${t}` })).toContainText('Active');
    await expect(add).toBeEnabled();
  });

  test('W-3 branch status: the old "Deactivate" is not offered while the new version loads', async ({ page }) => {
    await admin(page, '/branches');
    const t = tag();
    await page.getByLabel('Code').fill(`w3-${t}`);
    await page.getByLabel('Name (Arabic)').fill('فرع اختبار');
    await page.getByLabel('Name (English)').fill(`W3 branch ${t}`);
    await page.getByRole('button', { name: 'Add branch' }).click();
    const row = page.getByTestId('branch-row').filter({ hasText: `W3 branch ${t}` });
    const deactivate = row.getByRole('button', { name: /Deactivate/ });
    await expect(deactivate).toBeEnabled();
    const release = await holdRefresh(page, '**/branches**');
    const sent = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().includes('/api/v1/admin/branches/'));
    await deactivate.click();
    expect((await sent).status()).toBe(200);
    await expect(deactivate).toBeDisabled();
    release();
    await expect(row).toContainText('Inactive');
    await expect(row.getByRole('button', { name: /Reactivate/ })).toBeEnabled();
  });
});

test.describe('tenant configuration', () => {
  test('W-3 publish: saving and publishing are unavailable until the published version has loaded', async ({ page }) => {
    await admin(page, '/branding');
    const startDraft = page.getByRole('button', { name: 'Start a draft from the published version' });
    if (await startDraft.isVisible()) {
      await startDraft.click();
      await expect(page.getByLabel('Name (English)')).toBeVisible();
    }
    await page.getByLabel('Name (English)').fill('Hospitalia W3 Rebrand');
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    const release = await holdRefresh(page, '**/branding**');
    const published = page.waitForResponse((r) => r.url().endsWith('/publish') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Publish now' }).click();
    expect((await published).status()).toBe(200);
    await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
    release();
    await expect(page.getByTestId('config-history').locator('li').first()).toContainText('Hospitalia W3 Rebrand');
  });

  test('W-3 rollback: "Restore this version" waits for the restored version', async ({ page }) => {
    await admin(page, '/branding');
    // Its own published change, so there is an earlier version to restore (global setup resets configuration).
    const startDraft = page.getByRole('button', { name: 'Start a draft from the published version' });
    if (await startDraft.isVisible()) await startDraft.click();
    const name = `Hospitalia W3 Rollback ${tag()}`; // unique, so the wait below sees this publish and not an earlier one
    await page.getByLabel('Name (English)').fill(name);
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await page.getByRole('button', { name: 'Publish now' }).click();
    await expect(page.getByTestId('config-history').locator('li').first()).toContainText(name);
    const restore = page.getByTestId('config-history').getByRole('button', { name: 'Restore this version' }).first();
    const release = await holdRefresh(page, '**/branding**');
    const restored = page.waitForResponse((r) => r.url().endsWith('/rollback') && r.request().method() === 'POST');
    await restore.click();
    expect((await restored).status()).toBe(200);
    await expect(restore).toBeDisabled();
    release();
    await expect(page.getByTestId('config-history').locator('li').first()).not.toContainText(name);
  });

  test('W-3 new draft: "Start a draft" is not offered twice while the draft loads', async ({ page }) => {
    await admin(page, '/branding');
    const startDraft = page.getByRole('button', { name: 'Start a draft from the published version' });
    await expect(startDraft).toBeVisible(); // publish and rollback leave no open draft
    const release = await holdRefresh(page, '**/branding**');
    const created = page.waitForResponse((r) => r.url().endsWith('/config/drafts') && r.request().method() === 'POST');
    await startDraft.click();
    expect((await created).ok()).toBe(true);
    await expect(startDraft).toBeDisabled();
    release();
    await expect(page.getByLabel('Name (English)')).toBeVisible();
  });
});

test.describe('domains', () => {
  // `e2e-` hosts are also cleared by the integration reset; remove them here so the shared test database is left as found.
  test.afterAll(() => db((c) => c.query(`DELETE FROM app.tenant_domains WHERE hostname LIKE 'e2e-w3-%'`)));

  test('W-3 domain claim: "Add domain" waits for the refreshed list', async ({ page }) => {
    await admin(page, '/domains');
    const host = `e2e-w3-${tag()}.example.test`;
    const release = await holdRefresh(page, '**/domains**');
    await page.getByLabel('Hostname').fill(host);
    const add = page.getByRole('button', { name: 'Add domain' });
    await add.click();
    await expect(page.getByTestId('domain-txt')).toContainText(`_hl-verify.${host}`);
    await expect(add).toBeDisabled();
    release();
    await expect(page.getByTestId('admin-domains').locator('li', { hasText: host })).toContainText('Pending verification');
    await expect(add).toBeEnabled();
  });

  test('W-3 domain revoke: the row offers nothing until the revoked state has loaded', async ({ page }) => {
    await admin(page, '/domains');
    const host = `e2e-w3-${tag()}.example.test`;
    await page.getByLabel('Hostname').fill(host);
    await page.getByRole('button', { name: 'Add domain' }).click();
    const row = page.getByTestId('admin-domains').locator('li', { hasText: host });
    const revoke = row.getByRole('button', { name: 'Revoke' });
    await expect(revoke).toBeEnabled();
    const release = await holdRefresh(page, '**/domains**');
    const sent = page.waitForResponse((r) => r.url().endsWith('/revoke') && r.request().method() === 'POST');
    await revoke.click();
    expect((await sent).ok()).toBe(true);
    await expect(revoke).toBeDisabled();
    await expect(row.getByRole('button', { name: 'Check' })).toBeDisabled();
    release();
    await expect(row).toContainText('Revoked');
  });
});

test.describe('privacy requests', () => {
  const clear = () => db((c) => c.query(`DELETE FROM app.privacy_requests WHERE user_id = $1`, [PATIENT_A2_USER]));
  test.beforeAll(clear);
  test.afterAll(clear);

  test('W-3 erasure request: "Request deletion" is not offered again while the request loads', async ({ page }) => {
    await signIn(page, A, 'syn-patient-a2', '/profile');
    await page.goto(`${A}/lang?to=en&next=/profile`);
    const request = page.getByRole('button', { name: 'Request deletion of my data' });
    await request.click();
    const release = await holdRefresh(page, '**/profile**');
    const sent = page.waitForResponse((r) => r.url().endsWith('/erasure-requests') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Send request' }).click();
    expect((await sent).ok()).toBe(true);
    await expect(request).toBeDisabled();
    release();
    await expect(page.getByTestId('privacy-status')).toContainText('Deletion request received');
    await expect(request).toHaveCount(0);
  });

  test('W-3 privacy request handling: acknowledge and close wait for the new status', async ({ page }) => {
    await clear();
    await db((c) => c.query(`INSERT INTO app.privacy_requests (tenant_id, user_id, kind) VALUES ($1, $2, 'erasure')`, [TENANT_A, PATIENT_A2_USER]));
    await admin(page, '/privacy-requests');
    const row = page.getByTestId('admin-privacy').locator('li', { hasText: 'Synthetic Patient-A2' });
    const ack = row.getByRole('button', { name: 'Acknowledge' });
    const close = row.getByRole('button', { name: 'Close request' });
    let release = await holdRefresh(page, '**/privacy-requests**');
    let sent = page.waitForResponse((r) => r.url().endsWith('/acknowledge') && r.request().method() === 'POST');
    await ack.click();
    expect((await sent).ok()).toBe(true);
    await expect(ack).toBeDisabled();
    await expect(close).toBeDisabled();
    release();
    await expect(row).toContainText('Deletion request in review');
    await page.unrouteAll({ behavior: 'wait' });
    release = await holdRefresh(page, '**/privacy-requests**');
    sent = page.waitForResponse((r) => r.url().endsWith('/close') && r.request().method() === 'POST');
    await close.click();
    expect((await sent).ok()).toBe(true);
    await expect(close).toBeDisabled();
    release();
    await expect(row).toContainText('Deletion request closed');
  });
});

test.describe('clinician onboarding', () => {
  const users: string[] = [];
  const providers: string[] = [];
  async function providerMember(): Promise<string> {
    const id = crypto.randomUUID();
    await db(async (c) => {
      await c.query(`INSERT INTO app.users (id, idp_issuer, idp_subject) VALUES ($1, 'e2e-local', $2)`, [id, `e2e-w3-${id}`]);
      await c.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'provider')`, [TENANT_A, id]);
    });
    users.push(id);
    return id;
  }

  test('W-3 onboarding: "Create clinician profile" waits for the new profile', async ({ page }) => {
    const userId = await providerMember();
    const name = `Dr. W3 ${userId.slice(0, 6)}`;
    await admin(page, '/providers');
    await page.getByLabel('Member', { exact: true }).selectOption(userId);
    await page.getByLabel('Display name (Arabic)').fill('د. اختبار');
    await page.getByLabel('Display name (English)').fill(name);
    await page.getByLabel('Specialty (Arabic)').fill('طب عام');
    await page.getByLabel('Specialty (English)').fill('General practice');
    const create = page.getByRole('button', { name: 'Create clinician profile' });
    const release = await holdRefresh(page, '**/providers**');
    await create.click();
    await expect(page.getByLabel('Display name (English)')).toHaveValue(''); // the write succeeded
    await expect(create).toBeDisabled();
    release();
    await expect(page.locator('li', { hasText: name })).toContainText('Pending');
  });

  test('W-3 credential: "Add credential" is not offered twice while the credential loads', async ({ page }) => {
    const providerId = await db(async (c) =>
      (
        await c.query<{ id: string }>(
          `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status) VALUES ($1, 'د. اعتماد', $2, 'pending') RETURNING id`,
          [TENANT_A, `Dr. W3 cred ${tag()}`],
        )
      ).rows[0]!.id,
    );
    providers.push(providerId);
    await admin(page, '/providers');
    const card = page.locator('li', { hasText: 'Dr. W3 cred' });
    await card.locator('summary', { hasText: 'Add credential' }).click();
    await card.getByLabel('Licence number').fill('SYN-W3-001');
    await card.getByLabel('Issuing authority').fill('Synthetic Medical Council');
    await card.getByLabel('Valid from').fill('2025-01-01');
    const add = card.getByRole('button', { name: 'Add credential' });
    const release = await holdRefresh(page, '**/providers**');
    const sent = page.waitForResponse((r) => r.url().endsWith('/credentials') && r.request().method() === 'POST');
    await add.click();
    expect((await sent).ok()).toBe(true);
    await expect(add).toBeDisabled();
    release();
    await expect(card).toContainText('SYN-W3-001');
  });

  test('W-3 link login: "Link login" waits for the linked profile', async ({ page }) => {
    const userId = await providerMember();
    const providerId = await db(async (c) =>
      (
        await c.query<{ id: string }>(
          `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status) VALUES ($1, 'د. ربط', $2, 'pending') RETURNING id`,
          [TENANT_A, `Dr. W3 link ${tag()}`],
        )
      ).rows[0]!.id,
    );
    providers.push(providerId);
    await admin(page, '/providers');
    const card = page.locator('li', { hasText: 'Dr. W3 link' });
    await card.getByLabel('No login linked').selectOption(userId);
    const link = card.getByRole('button', { name: 'Link login' });
    const release = await holdRefresh(page, '**/providers**');
    const sent = page.waitForResponse((r) => r.url().endsWith('/link') && r.request().method() === 'POST');
    await link.click();
    expect((await sent).ok()).toBe(true);
    await expect(link).toBeDisabled();
    release();
    await expect(link).toHaveCount(0);
  });

  test.afterAll(() =>
    db(async (c) => {
      await c.query(`DELETE FROM app.provider_credentials WHERE provider_id = ANY($1::uuid[])`, [providers]);
      await c.query(`DELETE FROM app.providers WHERE id = ANY($1::uuid[]) OR user_id = ANY($2::uuid[])`, [providers, users]);
    }),
  );
});

test('W-3 mark read: "Mark as read" is not offered again while the list refreshes', async ({ page }) => {
  const note = await db(async (c) =>
    (
      await c.query<{ id: string }>(
        `INSERT INTO app.notifications (tenant_id, user_id, template_key, channel, status, dedupe_key, created_at)
         VALUES ($1, $2, 'encounter.updated', 'in_app', 'delivered', $3, now() + interval '3 minutes') RETURNING id`,
        [TENANT_A, PATIENT_A_USER, `e2e-w3-${tag()}`],
      )
    ).rows[0]!.id,
  );
  await signIn(page, A, 'syn-patient-a', '/appointments');
  await page.goto(`${A}/lang?to=en&next=/appointments`);
  const item = page.getByTestId('notifications').locator('li').first();
  const mark = item.getByRole('button', { name: 'Mark as read' });
  const release = await holdRefresh(page, '**/appointments**');
  const sent = page.waitForResponse((r) => r.url().endsWith(`/notifications/${note}/read`));
  await mark.click();
  expect((await sent).ok()).toBe(true);
  await expect(mark).toBeDisabled();
  release();
  await expect(item).not.toContainText('Unread');
  await expect(mark).toHaveCount(0);
});
