/**
 * D-50 (ADR-0013 §4) and the D-62 review fixes (UI designer + front-end engineer, 2026-12-02): clinician and admin sites warn 2 minutes before
 * the 15-minute inactivity limit in a modal dialog (WCAG 2.2 SC 2.2.1). Time is moved with Playwright's clock after the armed marker
 * (D-59 pattern). The server limits themselves are covered by tests/integration/session-lifecycle.test.ts.
 */
import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';
import { A, A_ADMIN, A_PROVIDER, holdWrites, signIn } from './helpers';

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

const notice = (page: Page) => page.getByRole('alertdialog', { name: /signed out soon/i });
const stay = (page: Page) => notice(page).getByRole('button', { name: 'Stay signed in' });

async function armedAt(page: Page, origin: string, login: string, path = '/') {
  await signIn(page, origin, login, path);
  await page.clock.install();
  await page.goto(`${origin}/lang?to=en&next=${path}`, { waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute('data-session-watch', 'armed');
}

for (const [label, origin, login] of [
  ['clinician', A_PROVIDER, 'syn-provider-a'],
  ['admin', A_ADMIN, 'syn-admin-a'],
] as const) {
  test(`${label}: a modal warning at 13 minutes; focus moves in, stays in, Escape does not dismiss`, async ({ page }) => {
    await armedAt(page, origin, login);
    await page.clock.fastForward('12:30');
    await expect(notice(page)).toHaveCount(0);
    await page.clock.fastForward('01:00');
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toHaveAttribute('aria-modal', 'true');
    await expect(stay(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(stay(page)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(stay(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(notice(page)).toBeVisible();
  });
}

test('stay → 2xx: the dialog closes, focus returns, the clock restarts', async ({ page }) => {
  await armedAt(page, A_PROVIDER, 'syn-provider-a');
  const back = page.getByRole('link').first();
  await back.focus();
  await page.clock.fastForward('13:30');
  await expect(stay(page)).toBeFocused();
  const touched = page.waitForResponse((r) => r.url().endsWith('/api/v1/me') && r.status() === 200);
  await stay(page).click();
  await touched;
  await expect(notice(page)).toHaveCount(0);
  await expect(back).toBeFocused();
  await page.clock.fastForward('12:30');
  await expect(notice(page)).toHaveCount(0);
  await page.clock.fastForward('01:00');
  await expect(notice(page)).toBeVisible();
});

test('stay → 5xx: the dialog stays with a bilingual error and can be retried; the countdown keeps running', async ({ page }) => {
  await armedAt(page, A_PROVIDER, 'syn-provider-a');
  await page.clock.fastForward('13:30');
  await page.route('**/api/v1/me', (r) => r.fulfill({ status: 503, body: '' }));
  await stay(page).click();
  await expect(notice(page)).toBeVisible();
  await expect(notice(page).getByRole('alert')).toContainText('could not reach the server');
  await expect(stay(page)).toBeEnabled();
  await page.unroute('**/api/v1/me');
  await stay(page).click();
  await expect(notice(page)).toHaveCount(0);
});

test('stay → 401: the signed-out message is announced, then the page reloads to the signed-out state', async ({ page }) => {
  await armedAt(page, A_PROVIDER, 'syn-provider-a');
  await page.clock.fastForward('13:30');
  await page.route('**/api/v1/me', (r) => r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"code":"UNAUTHENTICATED"}}' }));
  await stay(page).click();
  await expect(page.getByTestId('session-announcer')).toContainText('You have been signed out because there was no activity for 15 minutes.');
  const reloaded = page.waitForEvent('framenavigated');
  await page.clock.fastForward('00:02');
  await reloaded;
});

test('at 15 minutes the sign-out is announced first, the page reloads about 2 seconds later, and the reloaded page announces it again', async ({ page }) => {
  await armedAt(page, A_PROVIDER, 'syn-provider-a');
  await page.clock.fastForward('15:00');
  await expect(page.getByTestId('session-announcer')).toContainText('no activity for 15 minutes');
  const reloaded = page.waitForEvent('framenavigated');
  await page.clock.fastForward('00:02');
  await reloaded;
  await expect(page.getByTestId('session-signed-out')).toContainText('You have been signed out because there was no activity for 15 minutes.');
});

test('activity resets the clock (and reaches the server), so typing for 14 minutes is never cut off', async ({ page }) => {
  await armedAt(page, A_PROVIDER, 'syn-provider-a');
  await page.clock.fastForward('12:00');
  const touched = page.waitForRequest((r) => r.url().endsWith('/api/v1/me'));
  await page.keyboard.press('Shift');
  await touched;
  await page.clock.fastForward('12:00');
  await expect(notice(page)).toHaveCount(0);
  await page.clock.fastForward('01:30');
  await expect(notice(page)).toBeVisible();
});

test('the reload waits while a save is still in flight', async ({ page }) => {
  // A service of this test's own (never a shared seed row: toggling one would leak into other tests).
  const code = `e2e-st-${Date.now().toString(36)}`;
  await db((c) =>
    c.query(
      `INSERT INTO app.services (tenant_id, code, name_ar, name_en, modality, category, duration_minutes, price_minor, currency, status)
       VALUES ('0a0a0a0a-0000-4000-8000-00000000000a', $1, 'خدمة مؤقتة', $2, 'clinic', 'general-practice', 30, 0, 'EGP', 'active')`,
      [code, `ST service ${code}`],
    ),
  );
  await armedAt(page, A_ADMIN, 'syn-admin-a', '/services');
  const w = await holdWrites(page, '**/api/v1/admin/services/*', 'PATCH');
  await page.locator('li', { hasText: `ST service ${code}` }).getByRole('button', { name: 'Deactivate' }).click();
  await expect.poll(w.sent).toBe(1);
  let navigated = false;
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navigated = true;
  });
  await page.clock.fastForward('15:05');
  await page.clock.fastForward('00:05');
  expect(navigated).toBe(false);
  const reloaded = page.waitForEvent('framenavigated');
  w.release();
  await page.clock.fastForward('00:03');
  await reloaded;
  await db((c) => c.query(`DELETE FROM app.services WHERE code = $1`, [code]));
});

test('patient: no 15-minute warning', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a', '/profile');
  await page.clock.install();
  await page.goto(`${A}/lang?to=en&next=/profile`);
  await page.clock.fastForward('20:00');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
});

test('a new sign-in retires the session the browser still held', async ({ page, context }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/');
  const old = (await context.cookies(A_ADMIN)).find((c) => c.name.endsWith('hl_sid'))!.value;
  await signIn(page, A_ADMIN, 'syn-supervisor-a', '/release');
  const hash = createHash('sha256').update(old).digest('hex');
  const row = await db((c) => c.query<{ revoked_at: Date | null }>(`SELECT revoked_at FROM app.sessions WHERE token_hash = $1`, [hash]));
  expect(row.rows[0]?.revoked_at).not.toBeNull();
});
