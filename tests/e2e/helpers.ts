import { expect, type Page } from '@playwright/test';
import type pg from 'pg';

export const A = 'http://hospitalia.localhost:3000';
export const B = 'http://saudi-demo.localhost:3000';
export const A_PROVIDER = 'http://provider.hospitalia.localhost:3001';
export const A_ADMIN = 'http://admin.hospitalia.localhost:3002';

/** Dev IdP (oidc-provider devInteractions): login form, then consent (only until a grant exists). */
export async function completeIdp(page: Page, login: string, expectedUrl: string | RegExp) {
  await page.locator('input[name="login"]').fill(login);
  await page.locator('input[name="password"]').fill('synthetic');
  await page.locator('button[type="submit"]').click();
  const consent = page.locator('button[type="submit"]', { hasText: 'Continue' });
  await Promise.race([page.waitForURL(expectedUrl), consent.waitFor({ state: 'visible' })]);
  if (await consent.isVisible()) await consent.click();
  // QA-30 (pipeline 3145932449): the callback has its own per-address limit (20/min, R-23). The suite shares one address, so a callback
  // can be refused even when its sign-in start was not (the two fixed windows start about a second apart). Its 429 body is then the page,
  // and waiting for the app URL alone hung until the test timeout. Fail fast with a recognisable error instead; signIn retries.
  // A successful callback is a redirect and never a committed page, so landing on the callback path means it answered with an error body.
  const outcome = await Promise.race([
    page.waitForURL(expectedUrl).then(() => 'ok' as const),
    page.waitForURL((u) => u.pathname === '/api/v1/auth/callback').then(() => 'callback' as const),
  ]);
  if (outcome === 'ok') return;
  await page.waitForLoadState('domcontentloaded');
  if ((await page.locator('body').innerText()).includes('RATE_LIMITED')) throw new CallbackRateLimited();
  await page.waitForURL(expectedUrl);
}

/** The sign-in callback answered RATE_LIMITED (QA-30). The authorization code cannot be replayed later (dev IdP: 60 s), so start again. */
export class CallbackRateLimited extends Error {
  constructor() {
    super('sign-in callback was rate limited (QA-30)');
  }
}

export async function signIn(page: Page, origin: string, login: string, returnTo = '/profile') {
  const url = `${origin}/api/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
  for (let attempt = 1; ; attempt++) {
    await startSignIn(page, () => page.goto(url));
    try {
      await completeIdp(page, login, `${origin}${returnTo}`);
      return;
    } catch (e) {
      // The limit is a real control and stays on: wait for its window to pass and start the whole sign-in once more.
      if (!(e instanceof CallbackRateLimited) || attempt > 1) throw e;
      await page.waitForTimeout(61_000);
    }
  }
}

/**
 * Starts a sign-in (a navigation to /api/v1/auth/login, by URL or by clicking a link). The sign-in rate limit (20/min per IP, R-23)
 * is a real control and stays on: the whole suite shares one IP, so when it trips, wait for the window to pass and retry the same
 * request once instead of weakening the limit for tests (QA-26: a step-up link followed without this hit the limit).
 */
export async function startSignIn(page: Page, start: () => Promise<unknown>) {
  // QA-28: decide from what the page shows (D-44), not from network events — WebKit does not report the login's redirect response,
  // so waiting for it hung every sign-in there. The login either redirects onwards (IdP form or the app) or answers 429, whose JSON
  // body is the page; the redirect hop itself is never a committed page, so the first new URL is the outcome.
  const before = page.url();
  await start();
  await page.waitForURL((u) => u.href !== before);
  await page.waitForLoadState('domcontentloaded');
  const limited = async () =>
    new URL(page.url()).pathname === '/api/v1/auth/login' && (await page.locator('body').innerText()).includes('RATE_LIMITED');
  if (await limited()) {
    await page.waitForTimeout(61_000);
    await page.reload();
  }
}

export async function noHorizontalScroll(page: Page) {
  const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(sw).toBeLessThanOrEqual(cw);
}

/** Presses Tab until the predicate holds for the focused element (keyboard-only navigation). */
export async function tabUntil(page: Page, predicate: string, max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(predicate)) return;
  }
  throw new Error(`focus never reached: ${predicate}`);
}

/**
 * Holds the page refresh (the RSC request Next sends for router.refresh) for URLs matching `glob`, as on a slow connection, until
 * the returned function is called. API calls on the same path carry no `rsc` header and pass straight through.
 */
export async function holdRefresh(page: Page, glob: string): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route(glob, async (route) => {
    if (route.request().headers()['rsc']) await gate;
    await route.continue();
  });
  return release;
}

/**
 * QA-24: a checked-in synthetic booking of patient A with Dr. Synthetic Ahmed, 30 minutes long, at the first 5-minute step from
 * `fromMinutes` after now that overlaps no active booking of that clinician or patient. Both are exclusion constraints, and earlier
 * specs book real slots through the UI at times that depend on the clock, so a fixed offset could collide. Normally this is exactly
 * `fromMinutes`; it moves only when that time is taken.
 */
export async function checkedInBooking(c: pg.Client, fromMinutes: number): Promise<string> {
  return freeBooking(c, { fromMinutes, status: 'checked_in' });
}

/**
 * A synthetic booking with Dr. Synthetic Ahmed in the first free 30-minute window from `fromMinutes` after now (see QA-24), for patient A
 * unless another synthetic patient (and the user who books) is given.
 */
export async function freeBooking(
  c: pg.Client,
  o: { fromMinutes: number; toMinutes?: number; todayInCairo?: boolean; status: 'checked_in' | 'confirmed'; patientId?: string; createdBy?: string },
): Promise<string> {
  const r = await c.query<{ id: string }>(
    `WITH cand AS (SELECT date_trunc('minute', now()) + make_interval(mins => k) AS s FROM generate_series($1::int, $5::int, 5) AS k
                   WHERE NOT $6::boolean OR (date_trunc('minute', now()) + make_interval(mins => k)) AT TIME ZONE 'Africa/Cairo' >= date_trunc('day', now() AT TIME ZONE 'Africa/Cairo')
                                            AND (date_trunc('minute', now()) + make_interval(mins => k)) AT TIME ZONE 'Africa/Cairo' < date_trunc('day', now() AT TIME ZONE 'Africa/Cairo') + interval '1 day')
     INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency,
       cancellation_hours, created_by)
     SELECT '0a0a0a0a-0000-4000-8000-00000000000a', $3::uuid, 'a9d00001-0000-4000-8000-000000000001',
       'a5e10001-0000-4000-8000-000000000001', s, s + interval '30 minutes', $2::app.booking_status, 0, 0, 'EGP', 24, $4::uuid
     FROM cand
     WHERE NOT EXISTS (
       SELECT 1 FROM app.bookings b
       WHERE b.tenant_id = '0a0a0a0a-0000-4000-8000-00000000000a'
         AND (b.provider_id = 'a9d00001-0000-4000-8000-000000000001' OR b.patient_id = $3::uuid)
         AND b.status IN ('slot_held', 'payment_pending', 'confirmed', 'checked_in', 'in_progress', 'service_delivered', 'completed')
         AND tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(cand.s, cand.s + interval '30 minutes', '[)'))
     ORDER BY s LIMIT 1
     RETURNING id`,
    [o.fromMinutes, o.status, o.patientId ?? 'aaaa1001-0000-4000-8000-000000000001', o.createdBy ?? 'aaaa0001-0000-4000-8000-000000000001', o.toMinutes ?? o.fromMinutes + 60 * 24 * 14, o.todayInCairo ?? false],
  );
  if (!r.rows[0]) throw new Error(`no free 30-minute window between ${o.fromMinutes} and ${o.toMinutes} minutes from now`);
  return r.rows[0].id;
}

/**
 * Delays the server's answer to API writes matching `glob` and `method` until the returned function is called, as on a slow network,
 * and counts how many such requests the page sent (W-15: a control must not be usable again while its write is in flight).
 */
export async function holdWrites(page: Page, glob: string, method: string): Promise<{ release: () => void; sent: () => number }> {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let n = 0;
  await page.route(glob, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    n++;
    await gate;
    await route.continue();
  });
  return { release, sent: () => n };
}

/**
 * D-47: the E2E release (`RELEASE_ID` in playwright.config.ts) accepted for tenant A by its seeded clinical supervisor, so the patient
 * app may install and update its service worker there. Acceptances are append-only, so this is idempotent and never removed by a
 * spec; the global setup resets them per run. Tenant B is left without an acceptance.
 */
export async function acceptE2eRelease(): Promise<void> {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const { default: pg } = await import('pg');
  const c = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await c.connect();
  try {
    await c.query(
      `INSERT INTO app.release_acceptances (tenant_id, release_id, accepted_by, credential_id, licence_reference, statement_version)
       SELECT '0a0a0a0a-0000-4000-8000-00000000000a', 'e2e-1.0.0+local', 'aaaa0005-0000-4000-8000-000000000005', c.id, c.reference, 'v1'
       FROM app.provider_credentials c
       WHERE c.provider_id = 'a9d00004-0000-4000-8000-000000000004' AND c.credential_type = 'medical_license'
       ON CONFLICT (tenant_id, release_id) DO NOTHING`,
    );
  } finally {
    await c.end();
  }
}
