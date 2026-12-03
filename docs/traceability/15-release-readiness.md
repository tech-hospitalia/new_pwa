# 15 — Release readiness

## Verdict: **NO-GO**

Automated gates that can run here pass at `79b3bf2`, but release gates in CLAUDE.md §9–§11 are unmet. No compliance
(HIPAA, Saudi PDPL, Egyptian Law 151/2020) is claimed from test results.

## Metrics (from `04-requirements-traceability-matrix.csv`, 54 rows)
| Metric | Numerator / denominator | Value |
|---|---|---|
| Legacy functional parity (VERIFIED_PARITY + ENHANCED + REPLACED) | 12 / 33 applicable | 36.4% |
| — of which validated by automated tests | 11 / 33 | 33.3% |
| — of which fully validated, no blocked part | 7 / 33 | 21.2% |
| Implemented incl. partial | 15 / 33 | 45.5% |
| Applicable legacy requirements with tests | 16 / 33 | 48.5% |
| All rows with tests | 37 / 54 | 68.5% |
| Critical rows fully passing | 5 / 7 | 71.4% |
| Rows blocked (implementation or validation) | 20 / 54 | 37.0% |
| White-label rows passing (automated / complete proof) | 6 / 6 and 5 / 6 | 100% / 83.3% |
| Rows failing | 0 / 54 (NEW-SEC-002 fixed in code 2026-12-02; its production hop count is blocked, see `docs/release-scope.md`) | — |
Applicable = 35 legacy requirements minus 2 approved deprecations (Messenger, Firebase); LEG-BOOK-004 is a new requirement.

## Blocking items
| # | Blocker | Gate | Needed from |
|---|---|---|---|
| 1 | R-27 / QA-01: throttling keyed by BFF address (FAIL) | Unresolved high security finding | Owner authorization to fix |
| 2 | Stream Video not implemented; no sandbox call (AT04–AT10, AT14) | Phase 3 exit | Owner: network, sandbox, DPA |
| 3 | Legal texts placeholders; counsel review EG/SA | Missing legal notices | Counsel |
| 4 | Production IdP + workforce MFA (R-11) | Identity | Owner |
| 5 | Clinical owner sign-off on encounter rules (R-25); clinical UAT | Clinical UAT | Clinical owner |
| 6 | Device/BFCache/Home Screen/airplane-mode cases (R-24) and screen-reader audit | PWA and accessibility | QA with devices |
| 7 | Firefox/WebKit not re-run at `79b3bf2` | Cross-engine evidence | Push branch to run CI `e2e-cross` (owner approval) |
| 8 | Independent penetration test, restore drill in staging, DPIA, vendor reviews | Phase 5 | Owner |

## Ready
Tenant isolation, role matrix, booking concurrency (incl. deadlock fix), reconciliation, white-label configuration, PWA
static-only caching (Chromium), audit hash chain, fail-closed telemedicine and payments — all with passing automated evidence.
