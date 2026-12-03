# QA coverage matrix

Branch `qa/pwa-qa-setup` (from `phase-4-gap-closure` `c00dc9e`). Status values: **PASS** (ran, passed), **FAIL**, **NOT RUN**
(not executed here), **BLOCKED** (cannot run without a missing device, engine, sandbox or approval). Emulated ≠ physical device.
Requirement and acceptance-test traceability stays in `docs/requirements.md`; this matrix maps QA areas to the suites that cover them.

| Area | Suite(s) | Engine / environment | Status (2026-11-30) |
|---|---|---|---|
| Tenant resolution, branding, unknown domain (AT01) | `tests/e2e/branding.spec.ts`, `tests/integration/api-isolation.test.ts`, `tests/integration/qa-contracts.test.ts` | Chromium desktop, Node/PostgreSQL | PASS |
| Tenant config publish/rollback, contrast gate (F01) | `tests/integration/tenant-config.test.ts`, `tests/e2e/branding-admin.spec.ts` | Chromium, PostgreSQL | PASS |
| Domains: claim/verify/revoke (fake DNS) | `tests/integration/domains.test.ts`, `tests/e2e/branding-admin.spec.ts` | PostgreSQL, fake resolver | PASS (no real DNS/TLS: NOT RUN) |
| Per-tenant manifest/icons | `tests/e2e/pwa.spec.ts` (3b-1) | Chromium `pwa-chromium` | PASS |
| Module flags (blocked integrations off) | `tests/integration/qa-contracts.test.ts`, `tenant-config.test.ts`, `api-isolation.test.ts` | PostgreSQL | PASS |
| Intended-role permission matrix (26 rows) | `tests/integration/qa-permission-matrix.test.ts` | PostgreSQL over HTTP | PASS |
| Cross-tenant/role isolation (AT02) | `rls-isolation.test.ts`, `api-isolation.test.ts`, `surface-bypass.test.ts` | PostgreSQL | PASS |
| API schema contracts + DB postconditions | `tests/integration/qa-contracts.test.ts` | PostgreSQL over HTTP | PASS |
| Booking lifecycle, AT03 concurrency, idempotency | `booking.test.ts`, `reconciliation.test.ts`, `tests/e2e/booking.spec.ts`, `reconciliation.spec.ts` | PostgreSQL, Chromium | PASS |
| Lost response / reconnect without duplicates (3b-11) | `reconciliation.test.ts`, `tests/e2e/reconciliation.spec.ts` | PostgreSQL, Chromium (route-dropped response) | PASS automated; airplane-mode device: BLOCKED |
| Clinical notes visibility (F06, AT12) | `encounters.test.ts`, `tests/e2e/encounters.spec.ts` | PostgreSQL, Chromium | PASS automated; clinical owner sign-off: BLOCKED |
| Notification preferences (F09) | `notification-preferences.test.ts`, `tests/e2e/patient-settings.spec.ts` | PostgreSQL, Chromium | PASS |
| Privacy export/erasure, retention (F10) | `privacy.test.ts`, `tests/e2e/patient-settings.spec.ts` | PostgreSQL, Chromium | PASS automated; counsel approval: BLOCKED |
| Audit chain (R-08) | `audit-chain.test.ts` | PostgreSQL | PASS |
| Session / logout / next user (AT15) | `tests/e2e/auth.spec.ts`, `tests/e2e/pwa.spec.ts` | Chromium | PASS (media part: BLOCKED with video) |
| Service-worker cache policy, offline page, sign-out cache clear | `tests/e2e/pwa.spec.ts` (`pwa-chromium`, SW allowed) + `packages/web-bff/src/pwa.test.ts` | Chromium | PASS |
| SW update prompt with two builds (3b-6) | — | — | NOT RUN (no two-build harness yet) |
| Real install (Android Chrome, iOS Safari A2HS) (3b-2) | — | physical devices | BLOCKED |
| Real back/forward cache privacy, 18 cases (3b-10) | automated handler only in `pwa.spec.ts` | physical devices | BLOCKED (Playwright does not reproduce real BFCache) |
| Arabic RTL / English LTR, 320 px, keyboard | `booking.spec.ts`, `branding.spec.ts`, `tests/e2e/qa/mobile.spec.ts` | Chromium desktop + emulation | PASS |
| Mobile emulation (Pixel 7; iPhone 14 viewport on Chromium) | `tests/e2e/qa/mobile.spec.ts` | Chromium emulation | PASS (emulated only; not WebKit) |
| Automated a11y (axe WCAG 2.2 A/AA subset) | most E2E specs | Chromium | PASS (subset only) |
| Manual a11y: NVDA/JAWS, VoiceOver, TalkBack (AR/EN) | — | assistive tech + testers | BLOCKED |
| Firefox desktop | `chromium` specs via `pnpm test:e2e:cross` | Firefox 1543 not installed | BLOCKED |
| WebKit desktop | same | WebKit 2359 not installed | BLOCKED |
| Lab performance (3b-8), field CWV | — | Lighthouse/RUM | NOT RUN |
| Telemedicine / Stream Video (AT04–AT10, AT14) | fail-closed checks only | no SDK, no sandbox | BLOCKED |
| Backup/restore drill (AT16) | — | staging | NOT RUN |
