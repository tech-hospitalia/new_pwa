# QA release report — PWA QA setup run

**Verdict: NOT release-ready.** The automated gates that can run here pass. Device, cross-engine, clinical, legal, vendor-sandbox
and staging gates are BLOCKED or NOT RUN (listed below).

| Item | Value |
|---|---|
| Target baseline | `phase-4-gap-closure` = `c00dc9e3182849242dd38b0a6b333c132c9e9c02` (stacked on MR !3 `e3c8230`; `main` `9849bcf`) |
| QA branch / tested SHA | `qa/pwa-qa-setup` @ `18870c56981ab701377db250680497dfbecd4ab7` (local only: not pushed, no MR) |
| Run window | 2026-11-30 17:04:46–17:08:14 UTC |
| Environment | cloud container; Node v22.23.5; PostgreSQL 16.15; Playwright 1.63.0 with Chromium 1243 only |
| Data | synthetic tenants A (EG) and B (SA); synthetic patient, clinician and admin identities |

## Gates (fresh run at the tested SHA)
| Command | Exit | Result |
|---|---|---|
| `pnpm lint` | 0 | pass |
| `pnpm typecheck` | 0 | pass |
| `pnpm -r --filter './packages/*' build && pnpm build` | 0 | pass |
| `pnpm test` (unit) | 0 | 65 passed / 0 failed / 0 skipped (11 files) |
| `pnpm test:integration` (real PostgreSQL) | 0 | 166 passed / 0 failed / 0 skipped (15 files), incl. 6 contract + 26-row role matrix |
| `pnpm test:e2e` | 0 | 43 expected / 0 unexpected / 0 flaky / 0 skipped: `chromium` 28, `pwa-chromium` 3, `mobile-chromium` 6, `mobile-iphone-viewport` 6 |
| `pnpm test:e2e:cross` (Firefox, WebKit) | 1 | 0 executed: browser executables not installed → **BLOCKED** (QA-03) |
| `pnpm audit:verify` | 2 | **NOT RUN**: `MIGRATION_DATABASE_URL` not set in this shell; the same function passes in `tests/integration/audit-chain.test.ts` |

Baseline before any QA change (same commands at `c00dc9e`): all exit 0; unit 65, integration 134, E2E 31.
Reports: Playwright JSON `playwright-report/results.json` and raw logs in the session scratchpad (git-ignored, not committed).

## First-pass failures in this run (honest record)
- Contract suite did not load: `@hl/contracts` and `zod` are not root dependencies → relative import, no dependency added (QA-04).
- Cross-engine run: 56 launch failures (missing Firefox/WebKit) → recorded BLOCKED, projects kept opt-in.
- Sensitivity checks: one contract mapping and one role-matrix expectation were deliberately mutated; each run went red as
  expected and was reverted before commit.
No product functional regression was found. Product code was not changed.

## Open gates
| Gate | Status | Needed |
|---|---|---|
| Physical Android Chrome + iPhone Safari install; Home Screen; 18 back/forward privacy cases; airplane-mode reconciliation | BLOCKED | devices + testers (owner confirmed availability; not run) |
| Manual screen-reader audit AR/EN | BLOCKED | assistive-tech testers |
| Firefox / WebKit desktop | BLOCKED | engines (CI image ships them; CI change needs approval) |
| SW update with two builds (3b-6); lab performance (3b-8) | NOT RUN | harness work |
| Clinical owner sign-off D1/D2 | BLOCKED | clinical owner |
| Counsel: retention windows, erasure execution, EG/SA processing | BLOCKED | counsel |
| Stream Video, payments, email/SMS, production IdP/MFA | BLOCKED | approved vendors/sandboxes (no credentials requested or used) |
| AT16 restore drill | NOT RUN | staging |
| R-27 / QA-01, QA-02 throttling keyed by BFF address | OPEN (High/Medium) | owner decision on remediation |
| GitLab CI for this QA branch | NOT RUN | branch not pushed (per instruction) |

Registers: `coverage-matrix.md`, `integration-register.md`, `defect-register.md` (this folder); risks in `docs/risks.md`.
