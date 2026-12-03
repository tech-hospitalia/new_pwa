# Finish Prior-Phase QA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Approved scope (Mohamed, 2026-12-01): push `qa/pwa-qa-setup`, add a Firefox/WebKit CI job; no merge, no deploy. Executed natively.

**Goal:** Close every automatable QA gap for Phases 0–4 and hand the human-only gates over with run sheets.

**Architecture:** QA-only additions on `qa/pwa-qa-setup`: one CI job, two Playwright specs (update, lab perf), one restore-drill
script, manual run sheets, register updates. No product code changes.

**Tech Stack:** GitLab CI (`mcr.microsoft.com/playwright:v1.63.0-noble`), Playwright 1.63 (CDP for throttling), PostgreSQL 16 tools.

**Spec:** `docs/superpowers/specs/2026-12-01-finish-prior-phase-qa-design.md`

## Global Constraints
- No product behaviour change; no R-27 fix; no merge/deploy; synthetic data only; no credentials requested or used.
- No weakened assertions, `allow_failure`, retries or skips to get green. Misses become defects.
- Emulation and lab numbers are labelled as such; never counted as device or field evidence.

## Review Focus
1. Firefox/WebKit cannot resolve `*.localhost` → job maps every host in `/etc/hosts` before tests (Task 1).
2. The update test leaves a modified build id behind and breaks later specs → `try/finally` restore plus build id re-read check (Task 2).
3. Perf numbers from a cold first load inflate LCP → measure a warm second navigation and report both (Task 3).
4. Restore drill compares only totals and misses a tenant swap → compare counts per tenant per table (Task 4).
5. Drill database left behind → script drops it on exit (Task 4).

---

### Task 1: CI job `e2e-cross`
**Files:** Modify `.gitlab-ci.yml`, `playwright.config.ts` (cross projects get `serviceWorkers: 'block'` like `chromium`).
- Same services/variables as `full-stack`; before tests append to `/etc/hosts`: `127.0.0.1 hospitalia.localhost provider.hospitalia.localhost
  admin.hospitalia.localhost pending.hospitalia.localhost saudi-demo.localhost provider.saudi-demo.localhost admin.saudi-demo.localhost unknown-tenant.localhost`.
- Script: `pnpm setup:local && pnpm build && pnpm test:e2e:cross`; artifacts on failure.
- Verify: `pnpm exec playwright test --list` with `QA_ENGINES=firefox,webkit` lists 28 × 2; CI pipeline result recorded.

### Task 2: 3b-6 update prompt test
**Files:** Create `tests/e2e/pwa-update.spec.ts` (runs in `pwa-chromium`: widen its `testMatch` to `/pwa(-update)?\.spec\.ts$/`).
- Test `3b-6: a new deployment shows "update available"; no reload until accepted; old cache removed`:
  controlled page → type into a field → write new `apps/patient-web/.next/BUILD_ID` → `registration.update()` →
  expect `pwa-update` visible, field value still present (no reload) → click "Update now" → reload → `caches.keys()` equals
  `['hl-static-<new id>']` → restore BUILD_ID in `finally`.

### Task 3: 3b-8 lab performance
**Files:** Create `tests/e2e/qa/perf.spec.ts`; project `perf-lab` (Pixel 7, opt-in via `QA_PERF=1`); script `test:e2e:perf`.
- Pages: `/`, `/services` (tenant A, anonymous). CDP `Emulation.setCPUThrottlingRate {rate: 4}`, `Network.emulateNetworkConditions`
  (latency 150 ms, 1.6 Mbps down, 750 kbps up). Collect LCP, CLS (PerformanceObserver), TBT (long tasks − 50 ms), JS bytes.
- Assert targets LCP ≤ 2500 ms, CLS ≤ 0.1, TBT ≤ 200 ms; attach JSON with all numbers; label "LAB".

### Task 4: AT16 local restore drill
**Files:** Create `scripts/qa/restore-drill.sh`.
- `pg_dump -Fc` of `hl_test` (migration identity) → `createdb hl_restore_drill` → `pg_restore` → compare per-tenant row counts for
  tenant-owned tables, FK validity (`ALTER TABLE … VALIDATE` not needed: FKs restored), FORCE RLS flags, `verify_audit_chain()` empty,
  elapsed seconds → report to stdout; drop the drill DB on exit. Exit 1 on any mismatch.

### Task 5: Manual run sheets
**Files:** Create `docs/qa/manual/device-checks.md`, `docs/qa/manual/screen-reader-audit.md`; link `docs/uat-checklist.md`.

### Task 6: Evidence
Push branch, watch CI, update `docs/qa/*` and the release report with exit codes, SHA and pipeline ids.
