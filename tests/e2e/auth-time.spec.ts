/**
 * V-02: every sign-in asks the IdP for a fresh authentication (`prompt=login` and `max_age=0`, which obliges a conforming IdP to report
 * `auth_time`), and the session records when that authentication happened. Proves the dev IdP's claims, not a mock.
 */
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A, signIn } from './helpers';

test('V-02: sign-in requests a fresh authentication and the session records its auth_time', async ({ page }) => {
  const authorize = page.waitForRequest((r) => /^http:\/\/[^/]+:4010\//.test(r.url()) && new URL(r.url()).searchParams.has('client_id'));
  await signIn(page, A, 'syn-patient-a', '/profile');
  const u = new URL((await authorize).url());
  expect(u.searchParams.get('prompt')).toBe('login');
  expect(u.searchParams.get('max_age')).toBe('0');

  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const c = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await c.connect();
  try {
    const row = (
      await c.query<{ authenticated_at: Date | null; created_at: Date }>(
        `SELECT authenticated_at, created_at FROM app.sessions WHERE user_id = 'aaaa0001-0000-4000-8000-000000000001' AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      )
    ).rows[0]!;
    expect(row.authenticated_at).not.toBeNull();
    expect(row.authenticated_at!.getTime()).toBeLessThanOrEqual(row.created_at.getTime() + 1000);
    expect(row.created_at.getTime() - row.authenticated_at!.getTime()).toBeLessThan(2 * 60_000);
  } finally {
    await c.end();
  }
});
