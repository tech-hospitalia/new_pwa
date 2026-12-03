/**
 * Supervisor nav fix (D-46): each role sees only the admin pages it can open, and every page it sees opens without the
 * "not for you" state. Home ("/") sends a clinical supervisor to the first page they can open instead of a refusal.
 */
import { expect, test, type Page } from '@playwright/test';
import { A_ADMIN, signIn } from './helpers';

const sidebarHrefs = (page: Page) =>
  page.getByTestId('admin-sidebar').locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')!).filter((h) => h !== null));

async function everyLinkOpens(page: Page, hrefs: string[]) {
  for (const href of hrefs) {
    await page.goto(`${A_ADMIN}${href}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('This console is for tenant administrators.')).toHaveCount(0);
  }
}

test('a clinical supervisor sees only the release page; home takes them there', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-supervisor-a', '/release');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/release`);
  const hrefs = await sidebarHrefs(page);
  expect(hrefs).toEqual(['/release']);
  await everyLinkOpens(page, hrefs);
  await page.goto(`${A_ADMIN}/`);
  await expect(page).toHaveURL(`${A_ADMIN}/release`);
});

test('a tenant admin sees every admin page, and each one opens', async ({ page }) => {
  await signIn(page, A_ADMIN, 'syn-admin-a', '/');
  await page.goto(`${A_ADMIN}/lang?to=en&next=/`);
  const hrefs = await sidebarHrefs(page);
  expect([...hrefs].sort()).toEqual(['/', '/bookings', '/branches', '/branding', '/domains', '/patients', '/privacy-requests', '/providers', '/release', '/roles', '/services'].sort());
  await everyLinkOpens(page, hrefs);
});
