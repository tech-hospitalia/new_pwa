/** D-7 (ADR-0017 §6): the roles page shows members 50 at a time with a "Show more members" link; synthetic members are removed after. */
import { expect, test } from '@playwright/test';
import pg from 'pg';
import { A_ADMIN, signIn } from './helpers';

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

test('D-7 roles page: members are paged, and the next page continues the list', async ({ page }) => {
  const tag = Date.now().toString(36);
  const users = await db(async (c) => {
    const ids: string[] = [];
    for (let i = 0; i < 55; i++) {
      const u = await c.query<{ id: string }>(`INSERT INTO app.users (idp_issuer, idp_subject) VALUES ('e2e-local', $1) RETURNING id`, [`e2e-members-${tag}-${i}`]);
      ids.push(u.rows[0]!.id);
      await c.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'patient')`, [TENANT_A, u.rows[0]!.id]);
      // "Zz…" sorts after the seeded members, so the last of these lands on page 2.
      await c.query(`INSERT INTO app.patients (tenant_id, user_id, given_name, family_name) VALUES ($1, $2, 'Synthetic', $3)`, [TENANT_A, u.rows[0]!.id, `Zz${tag}${String(i).padStart(2, '0')}`]);
    }
    return ids;
  });
  try {
    await signIn(page, A_ADMIN, 'syn-admin-a', '/roles');
    await page.goto(`${A_ADMIN}/lang?to=en&next=/roles`);
    const rows = page.getByRole('main').locator('li');
    await expect(rows).toHaveCount(50);
    await expect(page.getByText(`Synthetic Zz${tag}54`)).toHaveCount(0);
    await page.getByRole('link', { name: 'Show more members' }).click();
    await expect(page.getByText(`Synthetic Zz${tag}54`)).toBeVisible();
    await expect(page.getByText(`Synthetic Zz${tag}00`)).toHaveCount(0);
  } finally {
    await db(async (c) => {
      await c.query(`DELETE FROM app.patients WHERE user_id = ANY($1::uuid[])`, [users]);
      await c.query(`DELETE FROM app.memberships WHERE user_id = ANY($1::uuid[])`, [users]);
      await c.query(`DELETE FROM app.users WHERE id = ANY($1::uuid[])`, [users]);
    });
  }
});
