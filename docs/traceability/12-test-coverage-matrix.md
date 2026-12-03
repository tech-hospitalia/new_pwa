# 12 — Test coverage matrix

Detailed per-requirement coverage: `docs/qa/coverage-matrix.md` (F/AT → tests) and column `test_ids` of `04-…csv`.

## Suites at `79b3bf2`
| Suite | Command | Files | Tests |
|---|---|---|---|
| Unit | `pnpm test` | 12 | 69 |
| Integration (real PostgreSQL 16, FORCE RLS) | `pnpm test:integration` | 17 | 173 |
| E2E Chromium projects (`chromium`, `pwa-chromium`, `mobile-chromium`, `mobile-iphone-viewport`) | `pnpm test:e2e` | 13 spec files (`qa/perf.spec.ts` opt-in, not in this count) | 50 |
| E2E Firefox/WebKit | CI job `e2e-cross` | — | 28 + 28 at `127fd2c` (pipeline 3135503858); not yet re-run at `79b3bf2` |

## Requirement → test coverage (from the matrix)
| Measure | Numerator / denominator | Value |
|---|---|---|
| Applicable legacy requirements with at least one automated test | 16 / 33 | 48.5% |
| All matrix rows (legacy + new) with at least one automated test | 37 / 54 | 68.5% |
| Critical rows with tests | 7 / 7 | 100% |
| Critical rows fully passing (no blocked part) | 5 / 7 | 71.4% (NEW-ENC-001 clinical sign-off, NEW-VID-001 sandbox) |

Uncovered applicable legacy rows are MISSING or BLOCKED features (nothing to test yet), listed in `10-prioritized-gap-register.md`.

## Mission tests added
- `tests/integration/parity-gaps.test.ts` — GAP-02/03/04 and GAP-01 review (overlap, STALE_VERSION).
- `tests/e2e/parity-gaps.spec.ts` — GAP-01 (incl. DST-safe offset, read-only multi-period), GAP-02 (focus, stale recovery), GAP-03, GAP-05 (incl. expired hold).
- `tests/integration/booking-contention.test.ts` — 10 rounds of two patients holding the same slot: one 201 + one 409, never 500.
- `apps/api/src/shared/retry.test.ts`, `packages/i18n/src/index.test.ts` (missing key fallback).
