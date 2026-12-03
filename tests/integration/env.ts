// Loads local .env when present (CI provides variables directly). Tests always target the isolated hl_test database.
try {
  process.loadEnvFile('.env');
} catch {
  /* no .env: CI */
}
process.env.HL_SILENT_LOGS = 'true';

export function testEnv() {
  const need = ['TEST_DATABASE_URL', 'TEST_MIGRATION_DATABASE_URL', 'TEST_WORKER_DATABASE_URL', 'AUTH_ISSUER', 'AUTH_CLIENT_SECRET', 'SESSION_SECRET'];
  for (const k of need) if (!process.env[k]) throw new Error(`integration tests require ${k} (run pnpm setup:local)`);
  return {
    appUrl: process.env.TEST_DATABASE_URL!,
    migratorUrl: process.env.TEST_MIGRATION_DATABASE_URL!,
    workerUrl: process.env.TEST_WORKER_DATABASE_URL!,
  };
}
