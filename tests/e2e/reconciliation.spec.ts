/**
 * Gate 3b-11 in the browser: the confirm request reaches the server and commits, but the response is dropped before the
 * browser sees it. The UI must say "Checking your booking…", reconcile with the same Idempotency-Key, and end on the true
 * server state with exactly one confirmation and one outbox event. Real-device airplane-mode checks remain manual evidence.
 */
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A, signIn } from './helpers';

test('confirm response lost after the server committed → one booking, one event, true state shown', async ({ page }) => {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  await signIn(page, A, 'syn-patient-a', '/services');
  await page.goto(`${A}/lang?to=en&next=/book/a5e10001-0000-4000-8000-000000000001`);
  await page.getByLabel('Clinician').selectOption({ label: 'Dr. Synthetic Sara' });
  await page.getByTestId('slot-list').getByRole('button').last().click();
  await page.getByTestId('booking-continue').click();

  const keys: string[] = [];
  let dropped = false;
  await page.route('**/api/v1/appointments/*/confirm', async (route) => {
    keys.push(route.request().headers()['idempotency-key'] ?? '');
    if (!dropped) {
      dropped = true;
      // The server receives and commits the confirmation (Node cannot resolve *.localhost: same request via 127.0.0.1 + Host)…
      const req = route.request();
      const u = new URL(req.url());
      // Cookies from the context: WebKit does not expose the Cookie header in request.allHeaders() for routed requests.
      const cookie = (await page.context().cookies(u.origin)).map((c) => `${c.name}=${c.value}`).join('; ');
      const res = await route.fetch({ url: `http://127.0.0.1:${u.port}${u.pathname}`, headers: { ...(await req.allHeaders()), host: u.host, cookie } });
      expect(res.status()).toBe(200);
      await route.abort('connectionreset'); // …but the browser never gets the response.
      return;
    }
    await route.continue();
  });

  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByTestId('booking-checking')).toContainText('Checking your booking');
  await page.waitForURL(/\/appointments\/[0-9a-f-]+\?confirmed=1/);
  const id = new URL(page.url()).pathname.split('/').pop()!;
  await expect(page.getByText('Confirmed').first()).toBeVisible();

  expect(keys.length).toBeGreaterThanOrEqual(2);
  expect(new Set(keys).size).toBe(1); // same intent, same key

  const c = new pg.Client({ connectionString: process.env.TEST_MIGRATION_DATABASE_URL });
  await c.connect();
  try {
    const ev = await c.query(`SELECT 1 FROM app.booking_status_events WHERE booking_id = $1 AND to_status = 'confirmed'`, [id]);
    const ob = await c.query(`SELECT 1 FROM app.outbox_events WHERE aggregate_id = $1 AND topic = 'booking.confirmed'`, [id]);
    expect([ev.rowCount, ob.rowCount]).toEqual([1, 1]);
  } finally {
    await c.end();
  }
});
