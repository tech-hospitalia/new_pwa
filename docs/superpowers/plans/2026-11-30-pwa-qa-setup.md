# Hospitalia PWA QA Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Owner instruction 2026-11-30 ("Apply the Hospitalia PWA QA setup now … continue past planning"): executed natively on local branch
> `qa/pwa-qa-setup` from the verified baseline. QA infrastructure and evidence only: no product change, no R-27 fix, no push/MR/merge/deploy.

**Goal:** Repeatable, honest QA for the patient PWA and its provider/admin surfaces: browser projects matched to the installed
engines, a separate service-worker suite, API contract and role-permission checks with server-side postconditions, QA registers
and a project-local QA skill.

**Architecture:** Reuse the existing pnpm scripts, Vitest integration harness (real PostgreSQL, synthetic tenants A/B) and Playwright
Test config. Add projects and specs; no new frameworks. Registers live in `docs/qa/` and link existing evidence instead of copying it.

**Tech Stack:** Playwright Test 1.63.0 (Chromium 1243 only installed), Vitest 5, Zod 4 contracts (`@hl/contracts`), PostgreSQL 16.

**Spec:** owner instruction above; `CLAUDE.md` §6, §9, §11 (AT01–AT16); approved `docs/superpowers/plans/2026-11-30-phases-2.5-to-6.md` (3b gates).
The referenced master context JSON and the ChatGPT pack file are not present in this workspace; this plan follows the handoff text.

## Baseline (verified 2026-11-30)
- `phase-4-gap-closure` = `origin/phase-4-gap-closure` = `c00dc9e3182849242dd38b0a6b333c132c9e9c02` (stacked on MR !3 `e3c8230`; `main` = `9849bcf`).
- QA branch `qa/pwa-qa-setup` created from `c00dc9e`. Earlier counts are not reused: the baseline is re-run.

## Global Constraints
- Synthetic data only; no production systems, secrets, real messages, payments, prescriptions or patients.
- Intended-role permission assertions only: no exploit construction, fuzzing, scanning or bypass attempts. R-27 is reviewed by reading code.
- Do not weaken assertions, skip tests or raise retries to pass. Failures go to the defect register, product code unchanged.
- Browser auth/storage state and traces never committed (`.gitignore`).
- Firefox/WebKit binaries are not installed and must not be installed here → those projects are defined but recorded NOT RUN.
- Emulated mobile ≠ physical device; physical iOS/Android, screen readers, clinical owner and legal approvals stay BLOCKED/NOT RUN.
- Stream Video (no SDK installed, no authorized sandbox) stays BLOCKED; no credentials requested or used.

## Review Focus
1. A route-mocked spec silently bypassed by the service worker (Playwright cannot route requests the SW fetches) → mocked suites run with service workers blocked; the SW suite runs alone (Task 2).
2. An API response drifting from its published Zod contract while UI tests still pass → contract suite parses real responses (Task 3).
3. A role matrix regression (e.g. admin reaching clinical data) hidden by UI-only checks → table-driven permission matrix over HTTP (Task 4).
4. Mobile viewport regressions (horizontal scroll, unreachable controls) in AR/EN → mobile emulation spec (Task 5).
5. A "pass" recorded for a check that never ran (missing engine, device, sandbox) → registers distinguish PASS/FAIL/NOT RUN/BLOCKED (Task 6).

---

### Task 1: Baseline run at `c00dc9e`
- [ ] Run `pnpm lint`, `pnpm typecheck`, `pnpm -r --filter './packages/*' build && pnpm build`, `pnpm test`, `pnpm test:integration`, `pnpm test:e2e`, each with its exit code recorded, raw logs in the scratchpad (not committed).

### Task 2: Playwright projects and service-worker separation
**Files:** Modify `playwright.config.ts`; Create `tests/e2e/qa/mobile.spec.ts` (Task 5); Modify `.gitignore`; Modify `package.json` scripts.
- Projects: `chromium` (all specs except `pwa.spec.ts` and `qa/mobile.spec.ts`, `serviceWorkers: 'block'`), `pwa-chromium` (`pwa.spec.ts`,
  `serviceWorkers: 'allow'`), `mobile-chromium` (`qa/mobile.spec.ts`, Pixel 7 emulation), `mobile-iphone-viewport` (same spec, iPhone 14 viewport
  forced onto Chromium, labelled "not WebKit"), and `firefox` / `webkit` (desktop core specs) only when `QA_ENGINES` lists them.
- Scripts: `test:e2e` unchanged in meaning (all default projects); `test:e2e:pwa`, `test:e2e:mobile`, `test:e2e:cross` (`QA_ENGINES=firefox,webkit`).
- Check: `pnpm exec playwright test --list` shows the projects; default run passes.

### Task 3: API contract suite (Vitest integration)
**Files:** Create `tests/integration/qa-contracts.test.ts`.
- For tenant A patient, clinician, admin and anonymous callers: parse real responses with `@hl/contracts` schemas
  (`currentTenantResponseSchema`, `meResponseSchema`, `serviceDetailSchema`, `slotSchema`, `appointmentSchema`, `consentStateSchema`,
  `notificationPreferencesSchema`, `providerEncounterViewSchema`, `adminConfigViewSchema`, `domainSchema`) and assert server-side
  postconditions in PostgreSQL (booking row/status/version, outbox row, audit row) after hold → confirm → cancel.
- Tenant B: features/branding differ from A; blocked integrations (telemedicine, payments) report `false`.

### Task 4: Intended-role permission matrix
**Files:** Create `tests/integration/qa-permission-matrix.test.ts`.
- Table `{ actor, host, method, path, expected }` for patient A, clinician A, admin A, patient B and anonymous across patient, provider and
  admin endpoints; each row asserts the exact status (200/401/403/404). No payload manipulation beyond normal requests.

### Task 5: Mobile emulation spec
**Files:** Create `tests/e2e/qa/mobile.spec.ts`.
- Anonymous catalog and signed-in appointments/profile at mobile size in AR and EN: no horizontal scroll, `dir` correct, key controls visible
  and ≥ 44 px tall, axe WCAG 2.2 A/AA subset clean, keyboard reaches the primary action.

### Task 6: QA registers, skill and report
**Files:** Create `docs/qa/coverage-matrix.md`, `docs/qa/integration-register.md`, `docs/qa/defect-register.md`, `docs/qa/release-report.md`,
`.claude/skills/hospitalia-qa/SKILL.md`.
- Registers link existing evidence (`docs/test-evidence/*`, `docs/requirements.md`, `docs/risks.md`) rather than copy it.
- R-27 code review (no reproduction) with remediation options in the defect register.
- Release report: per-suite counts with exit codes and SHA; open gates BLOCKED/NOT RUN; verdict "not release-ready".
