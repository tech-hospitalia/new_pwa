/**
 * QA-09: what a person enters before the page's JavaScript has loaded (React not yet hydrated) must not be lost.
 * Each step holds back the app's JS chunks, acts on the server-rendered form, releases the chunks, waits until React owns
 * the element, and then checks the value the form actually uses (request body or rendered state). Synthetic data only.
 * Mutating requests are captured and aborted, so no records change except the synthetic rows this spec inserts.
 */
import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import pg from 'pg';
import { A, A_ADMIN, A_PROVIDER, checkedInBooking, signIn } from './helpers';

const TENANT_A = '0a0a0a0a-0000-4000-8000-00000000000a';
const PATIENT_A_USER = 'aaaa0001-0000-4000-8000-000000000001';
/** App JavaScript only: CSS is left alone so the page renders, as it does for a person on a slow connection. */
const JS_CHUNKS = /\/_next\/static\/chunks\/.*\.js(\?|$)/;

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

/** Open `url` with the JS chunks held back, run `act` on the bare server HTML, then let the page hydrate. */
async function beforeHydration(page: Page, url: string, act: () => Promise<void>, hydratedProbe: (p: Page) => Locator) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const hold = async (route: import('@playwright/test').Route) => {
    await gate;
    await route.continue();
  };
  await page.route(JS_CHUNKS, hold);
  await page.goto(url, { waitUntil: 'commit' });
  await act();
  release();
  await page.waitForLoadState('load');
  await page.unroute(JS_CHUNKS, hold);
  // React has taken over once it has attached its fiber to the element.
  await expect.poll(() => hydratedProbe(page).evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactFiber')))).toBe(true);
}

/** Choose an option other than the preselected one; returns its value. */
async function chooseOther(select: Locator): Promise<string> {
  const current = await select.inputValue();
  const values = await select.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value));
  const other = values.find((v) => v && v !== current);
  if (!other) throw new Error('no alternative option to choose');
  await select.selectOption(other);
  return other;
}

/** Capture the JSON body of the next matching request and abort it (nothing is written). */
async function captureAndAbort(page: Page, pattern: string | RegExp, method: string): Promise<() => Promise<unknown>> {
  let resolve!: (r: Request) => void;
  const seen = new Promise<Request>((r) => (resolve = r));
  await page.route(pattern, async (route) => {
    if (route.request().method() !== method) return route.continue();
    resolve(route.request());
    await route.abort();
  });
  return async () => {
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`no ${method} ${String(pattern)} was sent`)), 15_000));
    return (await Promise.race([seen, timeout])).postDataJSON();
  };
}

test('admin forms keep what was entered before the page finished loading', async ({ page }) => {
  const tag = Date.now().toString(36);
  const ids = await db(async (c) => {
    // Two clinician-role members without a profile, so every member list has a non-default choice.
    const users = [crypto.randomUUID(), crypto.randomUUID()];
    for (const user of users) {
      await c.query(`INSERT INTO app.users (id, idp_issuer, idp_subject) VALUES ($1, 'e2e-local', $2)`, [user, `e2e-early-${user}`]);
      await c.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'provider')`, [TENANT_A, user]);
    }
    const p = await c.query<{ id: string }>(
      `INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, specialty_ar, specialty_en, status)
       VALUES ($1, 'د. إدخال مبكر', $2, 'عام', 'General', 'pending') RETURNING id`,
      [TENANT_A, `Dr. Early ${tag}`],
    );
    await c.query(`DELETE FROM app.privacy_requests WHERE user_id = $1`, [PATIENT_A_USER]);
    const pr = await c.query<{ id: string }>(`INSERT INTO app.privacy_requests (tenant_id, user_id, kind) VALUES ($1, $2, 'erasure') RETURNING id`, [TENANT_A, PATIENT_A_USER]);
    return { users, provider: p.rows[0]!.id, privacy: pr.rows[0]!.id };
  });

  try {
    await signIn(page, A_ADMIN, 'syn-admin-a', '/domains');
    await page.goto(`${A_ADMIN}/lang?to=en&next=/`);

    // A rejected value is explained, not reported as an unknown failure (QA-09 showed only the generic message).
    await page.goto(`${A_ADMIN}/domains`);
    await page.getByLabel('Hostname').fill('localhost');
    await page.getByRole('button', { name: 'Add domain' }).click();
    const alert = page.getByRole('alert').filter({ hasText: /\S/ }).first();
    await expect(alert).toBeVisible();
    await expect(alert).not.toContainText('Something went wrong');

    // Domain claim (the original QA-09 failure): the typed hostname is the one sent.
    const host = `e2e-early-${tag}.example.test`;
    await beforeHydration(
      page,
      `${A_ADMIN}/domains`,
      async () => {
        await page.getByLabel('Hostname').fill(host);
        await page.getByLabel('Used for').selectOption('provider');
      },
      (p) => p.getByLabel('Hostname'),
    );
    const claim = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/v1/admin/domains'));
    await page.getByRole('button', { name: 'Add domain' }).click();
    expect((await claim).postDataJSON()).toEqual({ hostname: host, surface: 'provider' });
    await expect(page.getByTestId('domain-txt')).toContainText(`_hl-verify.${host}`);
    // The claim refreshes the page; the new domain in the server-rendered list shows the refresh has landed. Navigating away
    // mid-refresh is aborted by Firefox (QA-13, CI 3141044683).
    await expect(page.getByTestId('admin-domains')).toContainText(host);

    // Branding draft: an early edit reaches the editor's state (the preview shows it).
    await page.goto(`${A_ADMIN}/branding`);
    const startDraft = page.getByRole('button', { name: 'Start a draft from the published version' });
    if (await startDraft.isVisible()) {
      await startDraft.click();
      await expect(page.getByLabel('Name (English)')).toBeVisible();
    }
    await beforeHydration(page, `${A_ADMIN}/branding`, () => page.getByLabel('Name (English)').fill(`Early Brand ${tag}`), (p) => p.getByLabel('Name (English)'));
    await expect(page.getByTestId('config-preview')).toContainText(`Early Brand ${tag}`);

    // Clinician onboarding, credential and working hours on the providers page.
    const card = page.locator('li', { hasText: `Dr. Early ${tag}` });
    let member = '';
    let linked = '';
    await beforeHydration(
      page,
      `${A_ADMIN}/providers`,
      async () => {
        member = await chooseOther(page.getByLabel('Member', { exact: true }));
        linked = await chooseOther(page.locator(`#link-${ids.provider.slice(0, 8)}`));
        await page.getByLabel('Display name (Arabic)').fill('د. اختبار');
        await page.getByLabel('Display name (English)').fill(`Dr. Onboard ${tag}`);
        await page.getByLabel('Specialty (Arabic)').fill('عام');
        await page.getByLabel('Specialty (English)').fill('General');
        await card.locator('summary', { hasText: 'Add credential' }).click();
        await card.getByLabel('Licence number').fill(`SYN-EARLY-${tag}`);
        await card.getByLabel('Issuing authority').fill('Synthetic Council');
        await card.getByLabel('Valid from').fill('2025-01-01');
        await card.locator('summary', { hasText: 'Working hours' }).click();
        // Times stay disabled until React sees the tick, so only the day can be chosen this early.
        await card.getByLabel('Sunday', { exact: true }).check();
      },
      (p) => p.getByLabel('Display name (English)'),
    );
    const onboard = await captureAndAbort(page, '**/api/v1/admin/providers', 'POST');
    await page.getByRole('button', { name: 'Create clinician profile' }).click();
    expect(await onboard()).toMatchObject({ userId: member, displayName: { en: `Dr. Onboard ${tag}` } });
    const link = await captureAndAbort(page, `**/api/v1/admin/providers/${ids.provider}/link`, 'POST');
    await card.getByRole('button', { name: 'Link login' }).click();
    expect(await link()).toEqual({ userId: linked });
    const cred = await captureAndAbort(page, `**/api/v1/admin/providers/${ids.provider}/credentials`, 'POST');
    await card.getByRole('button', { name: 'Add credential' }).click();
    expect(await cred()).toMatchObject({ reference: `SYN-EARLY-${tag}`, issuingAuthority: 'Synthetic Council', validFrom: '2025-01-01' });
    const hours = await captureAndAbort(page, `**/api/v1/admin/providers/${ids.provider}/availability`, 'PUT');
    await expect(card.getByLabel('Sunday from')).toBeEnabled(); // the early tick reached the form's state
    await card.getByRole('button', { name: 'Save working hours' }).click();
    expect(await hours()).toMatchObject({ rules: [{ weekday: 0, startMinute: 540, endMinute: 780 }] });

    // Privacy request: the resolution chosen early is the one sent.
    const sel = `#res-${ids.privacy.slice(0, 8)}`;
    await beforeHydration(page, `${A_ADMIN}/privacy-requests`, () => page.locator(sel).selectOption('completed'), (p) => p.locator(sel));
    const close = await captureAndAbort(page, `**/api/v1/admin/privacy-requests/${ids.privacy}/close`, 'POST');
    await page.locator('li', { has: page.locator(sel) }).getByRole('button', { name: 'Close request' }).click();
    expect(await close()).toEqual({ resolution: 'completed' });
  } finally {
    await db(async (c) => {
      await c.query(`DELETE FROM app.privacy_requests WHERE id = $1`, [ids.privacy]);
      await c.query(`DELETE FROM app.providers WHERE id = $1`, [ids.provider]);
      await c.query(`DELETE FROM app.memberships WHERE user_id = ANY($1::uuid[])`, [ids.users]);
      await c.query(`DELETE FROM app.users WHERE id = ANY($1::uuid[])`, [ids.users]);
    });
  }
});

test('patient forms keep what was entered before the page finished loading', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a2', '/profile');
  await page.goto(`${A}/lang?to=en&next=/`);

  // Notification choices: an early toggle is the value saved.
  const reminders = page.getByLabel('Remind me 10 minutes before an appointment');
  let before = false;
  await beforeHydration(
    page,
    `${A}/profile`,
    async () => {
      before = await reminders.isChecked();
      await reminders.setChecked(!before);
      // The profile editor is not in the server HTML (it opens on demand), so it cannot lose early input.
      await expect(page.getByLabel('Given name')).toHaveCount(0);
    },
    () => reminders,
  );
  const prefs = await captureAndAbort(page, '**/api/v1/notifications/preferences', 'PUT');
  await page.getByRole('button', { name: 'Save notification choices' }).click();
  expect(await prefs()).toMatchObject({ reminders: !before });

  // Booking: an early clinician and day choice survive the first re-render.
  const days = page.locator('label:has(input[name="day"])');
  let provider = '';
  let day = '';
  await beforeHydration(
    page,
    `${A}/book/a5e10001-0000-4000-8000-000000000001`,
    async () => {
      const opts = await page.getByLabel('Clinician').locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value).filter(Boolean));
      provider = opts[0]!;
      await page.getByLabel('Clinician').selectOption(provider);
      day = await days.nth(2).locator('input').inputValue();
      await days.nth(2).click();
    },
    (p) => p.getByLabel('Clinician'),
  );
  await page.getByTestId('slot-list').getByRole('button').first().click(); // local selection → re-render
  await expect(page.getByLabel('Clinician')).toHaveValue(provider);
  // QA-29: the chosen date, not a position — once the clinician applies, today can drop out of the list (no times left for them),
  // which moves every later day up by one.
  await expect(page.locator(`input[name="day"][value="${day}"]`)).toBeChecked();
});

test('W-1: a clinical note typed before the page finished loading is the note that is saved', async ({ page }) => {
  // A checked-in synthetic booking with Dr. Synthetic Ahmed, at its own time (apart from the encounter tests' bookings).
  const id = await db((c) => checkedInBooking(c, 135));
  await signIn(page, A_PROVIDER, 'syn-provider-a', '/');
  await page.goto(`${A_PROVIDER}/lang?to=en&next=/`);
  const note = `Synthetic early note ${Date.now().toString(36)}`;
  await beforeHydration(page, `${A_PROVIDER}/appointments/${id}`, () => page.getByLabel('Clinical note').fill(note), (p) => p.getByLabel('Clinical note'));
  const draft = await captureAndAbort(page, `**/api/v1/provider/appointments/${id}/encounter`, 'PUT');
  await page.getByRole('button', { name: 'Save draft' }).click();
  expect(await draft()).toEqual({ note });
});
