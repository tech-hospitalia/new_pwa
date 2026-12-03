import pg from 'pg';
import { migrate } from '../../apps/api/src/db/migrate.js';
import { seed } from '../../apps/api/src/db/seed.js';
import { resetPhase2 } from '../integration/global-setup.js';

/** Prepares hl_test and resets the synthetic first-time sign-up user so F02 is repeatable. Never touches hl_dev. */
export default async function globalSetup(): Promise<void> {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const url = process.env.TEST_MIGRATION_DATABASE_URL;
  const issuer = process.env.AUTH_ISSUER;
  if (!url || !issuer || !/\/hl_test(\?|$)/.test(url)) throw new Error('E2E requires TEST_MIGRATION_DATABASE_URL pointing at hl_test');
  await migrate(url, () => undefined);
  await seed(url, issuer);
  await resetPhase2(url);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    const u = await c.query<{ id: string }>(`SELECT id FROM app.users WHERE idp_issuer = $1 AND idp_subject = 'syn-patient-c'`, [issuer]);
    for (const { id } of u.rows) {
      for (const t of ['patients', 'sessions', 'memberships']) {
        // Identifier from a fixed constant list (identifiers cannot be bound as parameters).
        // eslint-disable-next-line no-restricted-syntax
        await c.query(`DELETE FROM app.${pg.escapeIdentifier(t)} WHERE user_id = $1`, [id]);
      }
      await c.query(`DELETE FROM app.users WHERE id = $1`, [id]);
    }
    await c.query('COMMIT');
  } finally {
    await c.end();
  }
}
