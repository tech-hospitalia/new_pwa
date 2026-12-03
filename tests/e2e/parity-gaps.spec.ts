/**
 * Legacy-parity remediation, browser part (docs/traceability/10-prioritized-gap-register.md):
 * GAP-01 admin sets clinician working hours (makes an onboarded clinician bookable; legacy LEG-BOOK-001 had fixed hours),
 * GAP-02 patient edits own profile (LEG-PROF-002), GAP-03 patient marks an update read (LEG-NOTIF-001/002),
 * GAP-05 a failed "choose another time" keeps the held booking visible and says so.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A, A_ADMIN, signIn } from './helpers';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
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

test('GAP-01: admin sets weekly working hours; the clinician becomes bookable only in those hours', async ({ page }) => {
  const tag = Date.now().toString(36);
  const ids = await db(async (c) => {
    const p = await c.query<{ id: string }>(
      `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, specialty_ar, specialty_en, status)
       VALUES ($1, 'د. ساعات تجريبي', $2, 'عام', 'General', 'approved') RETURNING id`,
      [TENANT_A, `Dr. Hours ${tag}`],
    );
    await c.query(
      `INSERT INTO app.provider_credentials (tenant_id, provider_id, credential_type, issuing_authority, reference, valid_from, status, verified_by, verified_at)
       VALUES ($1, $2, 'medical_license', 'Synthetic Council', $3, '2025-01-01', 'verified', 'aaaa0003-0000-4000-8000-000000000003', now())`,
      [TENANT_A, p.rows[0]!.id, `SYN-${tag}`],
    );
    const s = await c.query<{ id: string }>(
      `INSERT INTO app.services (tenant_id, code, name_ar, name_en, description_ar, description_en, preparation_ar, preparation_en, location_ar, location_en,
         category, modality, duration_minutes, price_minor, tax_rate_bp, currency, cancellation_hours, status)
       SELECT tenant_id, $1, name_ar, name_en || ' ' || $2, description_ar, description_en, preparation_ar, preparation_en, location_ar, location_en,
         category, modality, duration_minutes, price_minor, tax_rate_bp, currency, cancellation_hours, 'active'
       FROM app.services WHERE id = 'a5e10001-0000-4000-8000-000000000001' RETURNING id`,
      [`e2e-hours-${tag}`, tag],
    );
    await c.query(`INSERT INTO app.provider_services (tenant_id, provider_id, service_id) VALUES ($1, $2, $3)`, [TENANT_A, p.rows[0]!.id, s.rows[0]!.id]);
    return { provider: p.rows[0]!.id, service: s.rows[0]!.id };
  });

  const slots = async () =>
    page.evaluate(async ({ service, provider }) => {
      const from = new Date().toISOString().slice(0, 10);
      const r = await fetch(`/api/v1/services/${service}/availability?from=${from}&days=7&providerId=${provider}`);
      return ((await r.json()).items as { startsAt: string }[]).map((s) => s.startsAt);
    }, ids);

  await page.goto(`${A}/`);
  expect(await slots()).toEqual([]); // no working hours yet → not bookable

  await signIn(page, A_ADMIN, 'syn-admin-a', '/providers');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/providers`);
  const card = page.locator('li', { hasText: `Dr. Hours ${tag}` });
  await card.locator('summary', { hasText: 'Working hours' }).click();
  await card.getByLabel('Sunday', { exact: true }).check();
  await card.getByLabel('Sunday from').fill('09:00');
  await card.getByLabel('Sunday until').fill('11:00');
  await card.getByLabel('Wednesday', { exact: true }).check();
  await card.getByLabel('Wednesday from').fill('14:00');
  await card.getByLabel('Wednesday until').fill('15:00');
  // QA-16: hold back the refresh that brings the saved version, as on a slow connection. Until it arrives, saving again would
  // resend the old version and conflict, so Save is not offered.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route('**/providers**', async (route) => {
    if (route.request().headers()['rsc']) await gate;
    await route.continue();
  });
  const save = card.getByRole('button', { name: 'Save working hours' });
  await save.click();
  await expect(card.getByRole('status')).toContainText('Working hours saved.');
  await expect(save).toBeDisabled();
  release(); // later requests pass straight through the released gate
  // Save is offered again once the refreshed page has arrived: scan that settled page (QA-13: not mid-refresh).
  await expect(save).toBeEnabled();
  await expect(page).toHaveTitle(/\S/);
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);

  // Invalid range is refused in the form, and nothing is saved (the stored end time is still 15:00 after a reload).
  await card.getByLabel('Wednesday until').fill('13:00');
  await card.getByRole('button', { name: 'Save working hours' }).click();
  await expect(card.getByRole('alert')).toContainText('must end after it starts');
  await page.reload();
  await page.locator('li', { hasText: `Dr. Hours ${tag}` }).locator('summary', { hasText: 'Working hours' }).click();
  await expect(page.locator('li', { hasText: `Dr. Hours ${tag}` }).getByLabel('Wednesday until')).toHaveValue('15:00');

  await page.goto(`${A}/`);
  const got = await slots();
  expect(got.length).toBeGreaterThan(0);
  // Africa/Cairo local time (Egypt observes daylight saving): Sunday 09:00–11:00 and Wednesday 14:00–15:00 only.
  const cairo = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (const s of got) {
    const parts = Object.fromEntries(cairo.formatToParts(new Date(s)).map((p) => [p.type, p.value]));
    const day = DAYS.indexOf(parts.weekday!);
    const minute = Number(parts.hour) * 60 + Number(parts.minute);
    expect([0, 3]).toContain(day);
    if (day === 0) expect(minute >= 540 && minute < 660).toBe(true);
    if (day === 3) expect(minute >= 840 && minute < 900).toBe(true);
  }
});

test('GAP-02 + GAP-03: patient edits the profile and marks an update read', async ({ page }) => {
  const original = await db(async (c) => (await c.query<{ given_name: string }>(`SELECT given_name FROM app.patients WHERE id = 'aaaa1001-0000-4000-8000-000000000001'`)).rows[0]!.given_name);
  const note = await db(async (c) =>
    (
      await c.query<{ id: string }>(
        `INSERT INTO app.notifications (tenant_id, user_id, template_key, channel, status, dedupe_key, created_at)
         VALUES ($1, 'aaaa0001-0000-4000-8000-000000000001', 'encounter.updated', 'in_app', 'delivered', $2, now() + interval '1 minute') RETURNING id`,
        [TENANT_A, `e2e-gap03-${Date.now()}`],
      )
    ).rows[0]!.id,
  );
  await signIn(page, A, 'syn-patient-a', '/profile');
  await page.goto(`${A}/lang?to=en&next=/profile`);
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await page.getByLabel('Given name').fill('Edited');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByTestId('patient-name')).toContainText('Edited');
  expect((await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.reload();
  await expect(page.getByTestId('patient-name')).toContainText('Edited');
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await page.getByLabel('Given name').fill(original);
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByTestId('patient-name')).toContainText(original);

  await page.goto(`${A}/appointments`);
  const item = page.getByTestId('notifications').locator('li').first();
  await expect(item).toContainText('A visit summary was updated.');
  await expect(item).toContainText('Unread');
  await item.getByRole('button', { name: 'Mark as read' }).click();
  await expect(item).not.toContainText('Unread');
  await expect(item.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
  expect(await db(async (c) => (await c.query('SELECT read_at FROM app.notifications WHERE id = $1', [note])).rows[0].read_at)).not.toBeNull();
});

test('GAP-05: if releasing the held time fails, the review stays and the patient is told', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a', '/services');
  await page.goto(`${A}/lang?to=en&next=/book/a5e10001-0000-4000-8000-000000000001`);
  await page.getByLabel('Clinician').selectOption({ label: 'Dr. Synthetic Sara' });
  await page.getByTestId('slot-list').getByRole('button').last().click();
  await page.getByTestId('booking-continue').click();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toBeVisible();
  await page.route('**/api/v1/appointments/*/cancel', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"TENANT_UNAVAILABLE","correlationId":"x"}}' }));
  await page.getByRole('button', { name: 'Choose a different time' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Something went wrong. Please try again.' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toBeVisible();
  await page.unroute('**/api/v1/appointments/*/cancel');
  await page.getByRole('button', { name: 'Choose a different time' }).click();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toHaveCount(0);
});

test('GAP-01 review: a schedule the form cannot represent (two periods in a day) is shown read-only, not overwritten', async ({ page }) => {
  const tag = Date.now().toString(36);
  await db(async (c) => {
    const p = await c.query<{ id: string }>(
      `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status) VALUES ($1, 'د. فترتان', $2, 'approved') RETURNING id`,
      [TENANT_A, `Dr. Split ${tag}`],
    );
    for (const [a, b] of [[540, 600], [840, 900]]) {
      await c.query(`INSERT INTO app.availability_rules (tenant_id, provider_id, weekday, start_minute, end_minute) VALUES ($1, $2, 1, $3, $4)`, [TENANT_A, p.rows[0]!.id, a, b]);
    }
  });
  await signIn(page, A_ADMIN, 'syn-admin-a', '/providers');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/providers`);
  const card = page.locator('li', { hasText: `Dr. Split ${tag}` });
  await card.locator('summary', { hasText: 'Working hours' }).click();
  await expect(card.getByRole('note').filter({ hasText: 'cannot be edited here' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Save working hours' })).toBeDisabled();
});

test('GAP-05 review: a hold that expired on the server leaves the review instead of trapping the patient', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a', '/services');
  await page.goto(`${A}/lang?to=en&next=/book/a5e10001-0000-4000-8000-000000000001`);
  await page.getByLabel('Clinician').selectOption({ label: 'Dr. Synthetic Sara' });
  await page.getByTestId('slot-list').getByRole('button').last().click();
  await page.getByTestId('booking-continue').click();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toBeVisible();
  // What the worker does when a hold lapses (migration 0006): status expired, version + 1.
  await db((c) => c.query(`UPDATE app.bookings SET status = 'expired', version = version + 1, hold_expires_at = NULL WHERE patient_id = 'aaaa1001-0000-4000-8000-000000000001' AND status = 'slot_held'`));
  await page.getByRole('button', { name: 'Choose a different time' }).click();
  await expect(page.getByRole('heading', { name: 'Review your booking' })).toHaveCount(0);
});

test('GAP-02/03 review: focus is placed sensibly, and a stale profile save recovers after refresh', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a', '/profile');
  await page.goto(`${A}/lang?to=en&next=/profile`);
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await expect(page.getByLabel('Given name')).toBeFocused();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Edit profile' })).toBeFocused();

  // Someone else changed the profile meanwhile (another device): version moves on.
  await page.getByRole('button', { name: 'Edit profile' }).click();
  await db((c) => c.query(`UPDATE app.patients SET version = version + 1 WHERE id = 'aaaa1001-0000-4000-8000-000000000001'`));
  // QA-11: hold back the refresh that brings the newer version, as on a slow connection.
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route('**/profile**', async (route) => {
    if (route.request().headers()['rsc']) await gate;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Save profile' }).click();
  // Filter by text: Next.js also renders an empty role=alert route announcer.
  await expect(page.getByRole('alert').filter({ hasText: 'changed in another window' })).toBeVisible();
  // Until the newer version has arrived, saving again would only repeat the conflict, so it is not offered.
  await expect(page.getByRole('button', { name: 'Save profile' })).toBeDisabled();
  release(); // later requests pass straight through the released gate
  // QA-18: after a successful save the page refreshes to the saved version; hold that refresh too. Reopening the editor before it
  // arrives would start from the old version, so "Edit profile" keeps focus but is unavailable until then.
  let releaseSaved!: () => void;
  const saved = new Promise<void>((r) => (releaseSaved = r));
  await page.route('**/profile**', async (route) => {
    if (route.request().headers()['rsc']) await saved;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Save profile' }).click(); // refreshed version: now succeeds
  const edit = page.getByRole('button', { name: 'Edit profile' });
  await expect(edit).toBeFocused();
  await expect(edit).toHaveAttribute('aria-disabled', 'true');
  releaseSaved();
  // The refreshed page has landed once editing is offered again; only then navigate (QA-13: Firefox aborts a mid-refresh goto).
  await expect(edit).not.toHaveAttribute('aria-disabled', 'true');

  const n = await db(async (c) =>
    (
      await c.query<{ id: string }>(
        `INSERT INTO app.notifications (tenant_id, user_id, template_key, channel, status, dedupe_key, created_at)
         VALUES ($1, 'aaaa0001-0000-4000-8000-000000000001', 'booking.confirmed', 'in_app', 'delivered', $2, now() + interval '2 minutes') RETURNING id`,
        [TENANT_A, `e2e-focus-${Date.now()}`],
      )
    ).rows[0]!.id,
  );
  void n;
  await page.goto(`${A}/appointments`);
  await page.getByTestId('notifications').locator('li').first().getByRole('button', { name: /Mark as read/ }).click();
  await expect(page.getByRole('heading', { name: 'Updates' })).toBeFocused();
});
