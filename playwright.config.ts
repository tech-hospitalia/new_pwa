import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

try {
  process.loadEnvFile('.env');
} catch {
  /* CI provides env */
}

// E2E runs the real stack: dev IdP + API on the isolated hl_test database + production build of patient-web.
/** D-51 (8): one synthetic signing key per surface; each web server signs with its own. */
const E2E_KEYS = {
  patient: 'e2e-only-v2-patient-key-0123456789abcdef',
  provider: 'e2e-only-v2-provider-key-0123456789abcde',
  admin: 'e2e-only-v2-admin-key-0123456789abcdefghi',
};
const bff = (kid: string, secret: string) => ({ ...env, INTERNAL_PROXY_KEY_ID: kid, INTERNAL_PROXY_SECRET: secret });

const env = {
  ...process.env,
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? '',
  WORKER_DATABASE_URL: process.env.TEST_WORKER_DATABASE_URL ?? '',
  API_INTERNAL_URL: 'http://127.0.0.1:4000',
  // R-14: synthetic test-only v1 secret. With the v2 keys below and no INTERNAL_AUTH_V1_UNTIL the API refuses v1, so every E2E request
  // proves the v2 path (D-51 (8)). Synthetic values used nowhere else.
  INTERNAL_PROXY_SECRET: 'e2e-only-internal-proxy-secret-0123456789',
  INTERNAL_PROXY_KEYS: `e2e-pat=patient:${E2E_KEYS.patient},e2e-pro=provider:${E2E_KEYS.provider},e2e-adm=admin:${E2E_KEYS.admin}`,
  // R-27: browsers reach the Next.js servers directly in E2E; Next records the socket address as the one hop.
  TRUSTED_INGRESS_HOPS: '1',
  // ADR-0014 (E-6): local and CI hosts are plain HTTP; `next start` runs with NODE_ENV=production, so say so explicitly.
  PUBLIC_PROTO: 'http',
  // D-24: a synthetic release under clinical-owner review (the pipeline supplies the real one).
  RELEASE_ID: 'e2e-1.0.0+local',
  RELEASE_MANIFEST: resolve('tests/e2e/fixtures/release-manifest.json'),
  // ADR-0015 slice 2: the suite signs the same synthetic staff in dozens of times within minutes, far beyond any per-account limit a
  // person would hit; a 30-minute lock cannot be waited out the way the per-address limits are (QA-26/QA-30). The per-address limits stay
  // at their real values; the per-account lock itself is proven against PostgreSQL in tests/integration/account-lock.test.ts.
  RATE_LIMIT_ACCOUNT_SIGNIN: '100000/900',
  HL_SILENT_LOGS: 'true',
  NEXT_TELEMETRY_DISABLED: '1',
} as Record<string, string>;
delete env.NODE_ENV;

/**
 * QA projects (docs/qa/coverage-matrix.md):
 * - chromium: functional suites with service workers BLOCKED, so page.route() mocks are never bypassed by the worker
 *   (https://playwright.dev/docs/service-workers).
 * - pwa-chromium: the service-worker suite alone, workers allowed.
 * - mobile-*: emulation only (not physical devices); the iPhone project is Chromium at iPhone size, NOT WebKit/Safari.
 * - firefox/webkit: only when QA_ENGINES lists them AND their browsers are installed (not installed in this environment).
 */
const SW_SUITE = /pwa(-update|-release-gate)?\.spec\.ts$/;
const MOBILE_SUITE = /qa\/mobile\.spec\.ts$/;
const PERF_SUITE = /qa\/perf\.spec\.ts$/;
const engines = (process.env.QA_ENGINES ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const projects = [
  { name: 'chromium', testIgnore: [SW_SUITE, MOBILE_SUITE, PERF_SUITE], use: { ...devices['Desktop Chrome'], serviceWorkers: 'block' as const } },
  { name: 'pwa-chromium', testMatch: SW_SUITE, use: { ...devices['Desktop Chrome'], serviceWorkers: 'allow' as const } },
  { name: 'mobile-chromium', testMatch: MOBILE_SUITE, use: { ...devices['Pixel 7'] } },
  { name: 'mobile-iphone-viewport', testMatch: MOBILE_SUITE, use: { ...devices['iPhone 14'], defaultBrowserType: 'chromium' as const } },
  // Lab performance (3b-8): opt-in, Chromium only (uses the DevTools Protocol for throttling).
  ...(process.env.QA_PERF === '1' ? [{ name: 'perf-lab', testMatch: PERF_SUITE, use: { ...devices['Pixel 7'] } }] : []),
  ...(engines.includes('firefox') ? [{ name: 'firefox', testIgnore: [SW_SUITE, MOBILE_SUITE, PERF_SUITE], use: { ...devices['Desktop Firefox'], serviceWorkers: 'block' as const } }] : []),
  ...(engines.includes('webkit') ? [{ name: 'webkit', testIgnore: [SW_SUITE, MOBILE_SUITE, PERF_SUITE], use: { ...devices['Desktop Safari'], serviceWorkers: 'block' as const } }] : []),
];

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // List for humans; JSON (git-ignored) for the QA release report's per-suite counts.
  reporter: [['list'], ['json', { outputFile: 'playwright-report/results.json' }]],
  // Allows one wait for the real sign-in rate-limit window (tests/e2e/helpers.ts signIn, R-23).
  timeout: 120_000,
  use: { trace: 'off', screenshot: 'off' },
  projects,
  webServer: [
    { command: 'node infra/dev-idp/src/server.js', port: 4010, env, reuseExistingServer: !process.env.CI },
    { command: 'pnpm --filter @hl/api exec tsx src/main.ts', url: 'http://127.0.0.1:4000/api/v1/health', env, reuseExistingServer: !process.env.CI },
    { command: 'pnpm --filter @hl/patient-web exec next start -p 3000', port: 3000, env: bff('e2e-pat', E2E_KEYS.patient), reuseExistingServer: !process.env.CI },
    { command: 'pnpm --filter @hl/provider-web exec next start -p 3001', port: 3001, env: bff('e2e-pro', E2E_KEYS.provider), reuseExistingServer: !process.env.CI },
    { command: 'pnpm --filter @hl/admin-web exec next start -p 3002', port: 3002, env: bff('e2e-adm', E2E_KEYS.admin), reuseExistingServer: !process.env.CI },
  ],
});
