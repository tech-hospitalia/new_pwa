---
name: hospitalia-qa
description: Run and extend QA for the Hospitalia white-label PWA (hospitalia-group/new_pwa) — gates, Playwright projects, PWA/service-worker suite, API contracts, role matrix, registers and release report. Use when asked to test, verify, regression-check or report release readiness for this repository.
---

# Hospitalia QA

QA infrastructure and evidence only. Never change product behaviour, clinical rules or security controls to make a check pass.
No production systems, secrets, real patients, live messages, payments or prescriptions. Synthetic tenants A (Hospitalia Demo, EG)
and B (Saudi demo, SA) only.

## 1. Pin the baseline
- `git status`, `git rev-parse HEAD`, compare with the target ref; work on a QA branch or worktree; record the SHA in every report.
- Read `docs/STATUS.md`, `docs/qa/*`, `docs/requirements.md`, `docs/risks.md`, the latest `docs/test-evidence/*`.
- Do not reuse old counts: re-run.

## 2. Run the gates (record command, exit code, counts)
Never use `pnpm -s` to judge success: check exit codes. PostgreSQL must be running (`pg_isready`).
```
pnpm lint
pnpm typecheck
pnpm -r --filter './packages/*' build && pnpm build
pnpm test                 # unit
pnpm test:integration     # real PostgreSQL, synthetic tenants, role matrix, API contracts
pnpm test:e2e             # chromium (SW blocked) + pwa-chromium (SW allowed) + mobile emulation
pnpm test:e2e:pwa | pnpm test:e2e:mobile | pnpm test:e2e:cross   # focused runs; cross needs Firefox/WebKit installed
pnpm audit:verify         # audit hash chain (migration identity)
```
Per-project Playwright counts: `playwright-report/results.json` (git-ignored).

## 3. Projects and rules (`playwright.config.ts`)
- `chromium`: functional suites, `serviceWorkers: 'block'` so `page.route()` mocks are never bypassed by the worker.
- `pwa-chromium`: only `tests/e2e/pwa.spec.ts`, workers allowed. Keep SW-enabled tests out of route-mocked suites.
- `mobile-chromium` (Pixel 7) and `mobile-iphone-viewport` (iPhone size on Chromium, NOT WebKit) run `tests/e2e/qa/mobile.spec.ts`.
- `firefox`/`webkit` exist only with `QA_ENGINES`; never `playwright install` in the cloud runner. Missing engine = BLOCKED.
- One sign-in per person per test (sign-in rate limit, R-23/R-27); use separate browser contexts per role.
- No retries added, no skipped assertions, no weakened schemas. Traces off by default; never commit `.auth/`, traces or reports.

## 4. Writing checks
- Red-green: write the check, watch it fail for the right reason (or, for characterization of existing behaviour, prove it can fail
  with a temporary mutation and revert), then make harness code pass.
- API: parse real responses with `@hl/contracts` schemas (relative import from `packages/contracts/src`) and confirm the write in
  PostgreSQL (row/status/version, outbox, audit).
- Permissions: intended-role assertions only (200/401/403/404). No exploit construction, fuzzing, scanning or bypass attempts.
- Slots: use `patientFreeSlots()` (excludes the patient's own bookings); clean up bookings in `afterAll`.

## 5. Evidence and status vocabulary
Update `docs/qa/coverage-matrix.md`, `integration-register.md`, `defect-register.md`, `release-report.md`.
PASS / FAIL / NOT RUN / BLOCKED. Emulation ≠ device. Mock/fake ≠ sandbox proof. Missing device, clinical owner, counsel,
sandbox or CI evidence = BLOCKED or NOT RUN — never "release-ready" with an open gate. Report first-pass failures honestly.

## 6. Blocked until the owner provides access (do not request or use credentials yourself)
Stream Video sandbox, payment gateway, email/SMS vendor, production IdP/MFA, physical Android/iOS devices, screen-reader testers,
clinical owner sign-off, counsel review, staging for restore drill and lab performance, Firefox/WebKit engines.
