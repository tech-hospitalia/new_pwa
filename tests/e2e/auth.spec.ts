/** F02 sign-in/sign-up via real OIDC (dev IdP), AT02 host-bound sessions, AT15 sign-out cleanup. */
import { expect, test, type Page } from '@playwright/test';
import { startSignIn } from './helpers';

const A = 'http://hospitalia.localhost:3000';
const B = 'http://saudi-demo.localhost:3000';

async function completeIdp(page: Page, login: string, expectedUrl: string) {
  // Dev IdP (oidc-provider devInteractions): login form, then consent (only shown until a grant exists).
  await page.locator('input[name="login"]').fill(login);
  await page.locator('input[name="password"]').fill('synthetic');
  await page.locator('button[type="submit"]').click();
  const consent = page.locator('button[type="submit"]', { hasText: 'Continue' });
  await Promise.race([page.waitForURL(expectedUrl), consent.waitFor({ state: 'visible' })]);
  if (await consent.isVisible()) await consent.click();
  await page.waitForURL(expectedUrl);
}

async function signIn(page: Page, origin: string, login: string) {
  await startSignIn(page, () => page.goto(`${origin}/api/v1/auth/login?returnTo=/profile`));
  await completeIdp(page, login, `${origin}/profile`);
}

test('patient signs in on tenant A; session does not exist on tenant B; sign-out clears it', async ({ page, context }) => {
  await signIn(page, A, 'syn-patient-a');
  await expect(page.getByTestId('patient-name')).toHaveText('Synthetic Patient-A');

  const cookies = await context.cookies(A);
  const sid = cookies.find((c) => c.name === 'hl_sid');
  expect(sid?.httpOnly).toBe(true);
  expect(sid?.sameSite).toBe('Lax');
  expect(sid?.domain).toBe('hospitalia.localhost'); // host-only, never shared across tenants

  // Same browser, other tenant: no identity carried over.
  await page.goto(`${B}/profile`);
  await expect(page.getByTestId('signed-in')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'تسجيل الدخول' }).first()).toBeVisible();

  // Sign out on A.
  await page.goto(`${A}/profile`);
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await page.waitForURL(`${A}/`);
  expect((await context.cookies(A)).find((c) => c.name === 'hl_sid')).toBeUndefined();
  await page.goto(`${A}/profile`);
  await expect(page.getByTestId('patient-name')).toHaveCount(0);
  await expect(page.getByText('يرجى تسجيل الدخول للمتابعة.')).toBeVisible();
});

test('AT15: next user on the same browser sees none of the previous identity', async ({ page }) => {
  await signIn(page, A, 'syn-patient-a');
  await expect(page.getByTestId('patient-name')).toHaveText('Synthetic Patient-A');
  await page.getByRole('button', { name: 'تسجيل الخروج' }).click();
  await page.waitForURL(`${A}/`);
  // The page must not have retained the previous identity in storage.
  const storage = await page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length }));
  expect(storage).toEqual({ ls: 0, ss: 0 });
  await signIn(page, A, 'syn-provider-a');
  await expect(page.getByTestId('signed-in')).toBeVisible();
  await expect(page.getByText('Synthetic Patient-A')).toHaveCount(0);
});

test('F02: first-time user self-enrols as patient on tenant B and creates a minimum profile', async ({ page }) => {
  await signIn(page, B, 'syn-patient-c');
  await expect(page.getByText('لا يوجد ملف مريض لدى هذا المقدّم حتى الآن.')).toBeVisible();
  // Empty submit → focused, linked error summary.
  await page.getByRole('button', { name: 'حفظ الملف' }).click();
  const summary = page.getByRole('main').getByRole('alert');
  await expect(summary).toContainText('يرجى تصحيح ما يلي:');
  await expect(page.getByLabel('الاسم الأول')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('الاسم الأول').fill('Synthetic');
  await page.getByLabel('اسم العائلة').fill('Patient-C');
  await page.getByRole('button', { name: 'حفظ الملف' }).click();
  await expect(page.getByTestId('patient-name')).toHaveText('Synthetic Patient-C');

  // The new profile exists only on tenant B.
  await page.goto(`${A}/profile`);
  await expect(page.getByTestId('patient-name')).toHaveCount(0);
});

test('open redirect via returnTo is neutralised', async ({ page }) => {
  await startSignIn(page, () => page.goto(`${A}/api/v1/auth/login?returnTo=//evil.example`));
  await completeIdp(page, 'syn-patient-a', `${A}/`);
  expect(new URL(page.url()).host).toBe('hospitalia.localhost:3000');
});
