# 13 — QA execution report

| Item | Value |
|---|---|
| Branch / SHA tested | `parity/legacy-traceability` @ `79b3bf2` (local; not pushed) |
| Base | `qa/pwa-qa-setup` @ `127fd2c` |
| Run | 2026-12-01 02:35:27–02:38:33 UTC, cloud container, Node 22, PostgreSQL 16.15, Playwright 1.63.0 (Chromium only locally) |
| Data | synthetic tenants A (EG) and B (SA); synthetic identities only |

## Gates
| Command | Exit | Result |
|---|---|---|
| `pnpm lint` | 0 | pass |
| `pnpm typecheck` | 0 | pass |
| `pnpm -r --filter './packages/*' build && pnpm build` | 0 | pass |
| `pnpm test` | 0 | 69 passed / 0 failed (12 files) |
| `pnpm test:integration` | 0 | 173 passed / 0 failed (17 files) |
| `pnpm test:e2e` | 0 | 50 passed / 0 failed / 0 flaky |
| Firefox + WebKit (`e2e-cross`) | — | **NOT RUN at `79b3bf2`** (engines only in CI image; branch not pushed). Last result 28/28 each at `127fd2c` |
| Device, screen-reader, airplane-mode sheets | — | BLOCKED (no devices/testers) |

Baseline at `127fd2c` before the mission: all exit 0; unit 65, integration 166, E2E 44.

## TDD lifecycle record
| Gap | RED observed | Root cause | GREEN | Review | Regression |
|---|---|---|---|---|---|
| GAP-01..05 | yes (E2E/integration red on Chromium before code) | missing UI/API; RLS-only UPDATE; flag override missing; ignored result | `4e5d94f` | independent review agent: 5 medium + 6 low findings | full suite |
| GAP-05 error not shown | yes | DEF-I18N-01: `translate()` threw on unknown keys | unit test first, then fix | — | full suite |
| Review findings | **process slip:** review tests were written before being run red; red was then verified by stashing the fixes and running against the pre-fix UI (all failed as expected), then restored | see `14-…md` D-M2/D-M3 | `79b3bf2` | — | full suite |
| NEW-DEF-BOOK-01 | yes: concurrent reschedule returned `[200,500]` | PostgreSQL deadlock `40P01` in the exclusion check (pg log), pre-existing since Phase 2 | retry once + map to CONFLICT | — | contention test 3/3 isolated runs + full suite |

## First-pass failures (honest record)
1. Legacy tree fetch returned 0 files (shell loop) → rewritten as a script.
2. GAP-01 E2E fixture SQL parameter error → fixture fixed.
3. GAP-05 E2E: no error rendered → DEF-I18N-01 (product defect, fixed).
4. Integration `[200,500]` on concurrent reschedule → NEW-DEF-BOOK-01 (product defect, fixed).
5. First contention test skipped rounds on 429 without cancelling the winning hold, leaking holds into later files (15 failures) → rewritten to cancel every winner.
6. Then `[201,429]`: the in-process per-patient booking limiter (30/min) was shared with earlier booking tests in the same file. Confirmed by elimination: the hold limit is stored in the database and would persist across API instances, yet the test passes with a fresh instance (own file). No assertion was weakened; limits unchanged.
