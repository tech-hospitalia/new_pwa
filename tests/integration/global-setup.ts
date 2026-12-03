import { migrate } from '../../apps/api/src/db/migrate.js';
import pg from 'pg';
import { seed, SEED } from '../../apps/api/src/db/seed.js';

export default async function setup(): Promise<void> {
  try {
    process.loadEnvFile('.env');
  } catch {
    /* CI */
  }
  const url = process.env.TEST_MIGRATION_DATABASE_URL;
  const issuer = process.env.AUTH_ISSUER;
  if (!url || !issuer) throw new Error('TEST_MIGRATION_DATABASE_URL and AUTH_ISSUER are required (pnpm setup:local)');
  if (!/\/hl_test(\?|$)/.test(url)) throw new Error('refusing to run integration setup against a non-test database');
  await migrate(url, () => undefined);
  await seed(url, issuer);
  await resetPhase2(url);
}

/** Resets transactional Phase 2 data in hl_test only, so slot-dependent tests are repeatable. Audit history is kept. */
export async function resetPhase2(url: string): Promise<void> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query('DELETE FROM app.notifications');
    await c.query('DELETE FROM app.outbox_events');
    await c.query('DELETE FROM app.idempotency_keys');
    // Encounters are immutable for every role (trigger); only the table owner may TRUNCATE them in hl_test.
    await c.query('TRUNCATE app.encounter_addenda, app.encounters');
    // Config history from earlier runs: restore the seeded version 1 as the published one (owner-only, test DB only).
    // Domains claimed by integration/E2E runs.
    await c.query(`DELETE FROM app.tenant_domains WHERE hostname LIKE 'it-%' OR hostname LIKE 'e2e-%'`);
    await c.query('ALTER TABLE app.tenant_config_versions DISABLE TRIGGER tenant_config_guard');
    await c.query('DELETE FROM app.tenant_config_versions WHERE version > 1');
    await c.query(`UPDATE app.tenant_config_versions SET status = 'published' WHERE version = 1`);
    await c.query('ALTER TABLE app.tenant_config_versions ENABLE TRIGGER tenant_config_guard');
    await c.query('DELETE FROM app.booking_status_events');
    await c.query('DELETE FROM app.bookings');
    await c.query(`DELETE FROM app.provider_services WHERE service_id IN (SELECT id FROM app.services WHERE code LIKE 'it-%' OR code LIKE 'e2e-%')`);
    await c.query(`DELETE FROM app.services WHERE code LIKE 'it-%' OR code LIKE 'e2e-%'`);
    await c.query(`UPDATE app.providers SET status = 'pending' WHERE id = $1`, [SEED.providers.aPending]);
    await c.query(`UPDATE app.provider_credentials SET status = 'pending', verified_by = NULL, verified_at = NULL WHERE provider_id = $1`, [SEED.providers.aPending]);
    await c.query(`UPDATE app.memberships SET status = 'revoked' WHERE user_id = $1 AND role <> 'patient'`, [SEED.users.patientA2.id]);
    // D-24 acceptances are append-only for every role; only the table owner may clear them, and only in hl_test.
    await c.query('ALTER TABLE app.release_acceptances DISABLE TRIGGER USER');
    await c.query('DELETE FROM app.release_acceptances');
    await c.query('ALTER TABLE app.release_acceptances ENABLE TRIGGER USER');
    // Clinicians created by tests (onboarding, working hours, workforce) are removed so the providers page and slot lists do not
    // grow with every run (found 2026-12-02: 85 leftovers made /providers too slow to hydrate in the early-input test).
    const seeded = Object.values(SEED.providers);
    for (const t of ['availability_rules', 'provider_services', 'provider_credentials']) {
      // Identifier from a fixed constant list (identifiers cannot be bound as parameters).
      // eslint-disable-next-line no-restricted-syntax
      await c.query(`DELETE FROM app.${pg.escapeIdentifier(t)} WHERE provider_id <> ALL($1::uuid[])`, [seeded]);
    }
    await c.query('DELETE FROM app.providers WHERE id <> ALL($1::uuid[])', [seeded]);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}
