import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** Same shape the API and the acceptance table accept (migration 0014). */
export const RELEASE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,79}$/;

const SQL_MISSING = `SELECT t.slug FROM app.tenants t
  WHERE t.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM app.release_acceptances a WHERE a.tenant_id = t.id AND a.release_id = $1)
  ORDER BY t.slug`;

/**
 * D-24 release gate: passes only when every active tenant's clinical owner has accepted the release. Runs as the migration
 * identity (it must see every tenant) inside a READ ONLY transaction. It only reports; it never deploys or promotes anything —
 * promotion still needs the owner's go-live authorisation (CLAUDE.md §10, phase 6).
 */
export async function releaseGate(url: string, releaseId: string): Promise<{ ok: boolean; missing: { slug: string }[] }> {
  if (!RELEASE_ID_PATTERN.test(releaseId)) throw new Error('invalid release id');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN READ ONLY');
    const r = await c.query<{ slug: string }>(SQL_MISSING, [releaseId]);
    await c.query('COMMIT');
    return { ok: r.rowCount === 0, missing: r.rows };
  } finally {
    await c.end();
  }
}

// CLI: exit 0 = accepted everywhere; 1 = waiting for one or more tenants; 2 = usage or configuration error.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const releaseId = process.argv[2] ?? '';
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url || !RELEASE_ID_PATTERN.test(releaseId)) {
    console.error('usage: MIGRATION_DATABASE_URL=… release-gate <release-id>');
    process.exit(2);
  }
  releaseGate(url, releaseId)
    .then(({ ok, missing }) => {
      if (ok) console.log(`release ${releaseId}: accepted by the clinical owner of every active tenant`);
      else console.log(`release ${releaseId}: waiting for clinical-owner acceptance from: ${missing.map((m) => m.slug).join(', ')}`);
      process.exit(ok ? 0 : 1);
    })
    .catch((e: Error) => {
      console.error(`release gate error: ${e.message}`);
      process.exit(2);
    });
}
