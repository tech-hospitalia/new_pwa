import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * R-08 operator check: verifies every audit chain (per tenant and platform scope). Runs with the migration identity,
 * prints only tenant ids and row ids (no audit content). Exit code 1 when any chain is broken.
 */
export async function verifyAuditChains(connectionString: string): Promise<{ tenantId: string | null; brokenId: string }[]> {
  const c = new pg.Client({ connectionString });
  await c.connect();
  try {
    const r = await c.query<{ tenant_id: string | null; broken_id: string }>('SELECT tenant_id, broken_id FROM app.verify_audit_chain()');
    return r.rows.map((x) => ({ tenantId: x.tenant_id, brokenId: x.broken_id }));
  } finally {
    await c.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // `pnpm audit:verify` runs with apps/api as the working directory: load the repository root .env (if present).
  try {
    process.loadEnvFile(join(dirname(fileURLToPath(import.meta.url)), '../../../../.env'));
  } catch {
    /* environment provided */
  }
  // AUDIT_DB=test checks the isolated test database (synthetic QA runs); default is the migration database.
  const url = process.env.AUDIT_DB === 'test' ? process.env.TEST_MIGRATION_DATABASE_URL : process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error(process.env.AUDIT_DB === 'test' ? 'TEST_MIGRATION_DATABASE_URL is required' : 'MIGRATION_DATABASE_URL is required');
    process.exit(2);
  }
  const broken = await verifyAuditChains(url);
  if (broken.length === 0) console.log('audit chains intact');
  else for (const b of broken) console.error(`audit chain broken: tenant=${b.tenantId ?? 'platform'} first_bad_row=${b.brokenId}`);
  process.exit(broken.length === 0 ? 0 : 1);
}
