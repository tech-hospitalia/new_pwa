# 10 — Prioritized gap register

Sources: matrix `04-…csv`, target audit `03-…md` (TGT-GAP-*), business-logic comparison `05-…md`. Priority: P0 blocks the
enabled scope; P1 needed before pilot; P2 deferrable. "Owner" = who must act.

## Fixed in this mission (TDD lifecycle; evidence in `13-qa-execution-report.md`)
| ID | Gap | Commit | Tests |
|---|---|---|---|
| GAP-01 / TGT-GAP-01 | No UI for clinician working hours; then (review) silent overwrite, multi-period loss, overlap accepted | `4e5d94f`, `79b3bf2` | `tests/e2e/parity-gaps.spec.ts`, `tests/integration/parity-gaps.test.ts` |
| GAP-02 / TGT-GAP-02 | No patient profile edit (LEG-PROF-002); then stale-version recovery, focus | `4e5d94f`, `79b3bf2` | same |
| GAP-03 / TGT-GAP-03 | Notifications could not be marked read; UPDATE relied on RLS only | `4e5d94f`, `79b3bf2` | same |
| GAP-04 / TGT-GAP-04 | `/tenants/current` could report home services on while blocked | `4e5d94f` | `parity-gaps.test.ts` |
| GAP-05 / TGT-GAP-05 | Releasing a hold ignored failure; expired hold trapped the patient | `4e5d94f`, `79b3bf2` | `parity-gaps.spec.ts` |
| DEF-I18N-01 | `translate()` threw on unknown keys, hiding every error message | `4e5d94f` | `packages/i18n/src/index.test.ts` |
| NEW-DEF-BOOK-01 | Concurrent booking writes deadlocked → HTTP 500 | `79b3bf2` | `tests/integration/booking-contention.test.ts`, `retry.test.ts` |

## Open
| P | ID | Gap | Owner / decision needed | Status |
|---|---|---|---|---|
| P0 | NEW-VID-001 | Stream Video not implemented (Phase 3 exit gate) | Owner: network + sandbox + DPA | BLOCKED |
| P0 | R-27 / QA-01/02 | Throttling keyed by BFF address | Owner authorization to fix | OPEN (FAIL) |
| P0 | TGT-GAP-09 / LEG-TERMS-001 | Terms/privacy are placeholders while consent references them | Counsel (EG, SA) | BLOCKED |
| P0 | R-11 | Production IdP with workforce MFA; phone OTP/recovery (LEG-AUTH-001/003) | Owner: IdP selection | BLOCKED |
| P1 | TGT-GAP-07 | Booking lifecycle stops at `checked_in` (no `in_progress → completed`); blocks rating (LEG-RATE-001) | Clinical/product: completion rule | OPEN — decision |
| P1 | TGT-GAP-06 | Service description/preparation/modality not editable in admin | Product: confirm scope | OPEN — decision |
| P1 | TGT-GAP-08 | Provider onboarding needs an existing signed-in user (no invite) | Product + IdP | OPEN — decision |
| P1 | LEG-CALL-001 | Callback request workflow (queue owner, hours, SLA) | Owner | OPEN — decision |
| P1 | LEG-BOOK-002 | Reason for visit at booking | Clinical owner (minimisation, who may read) | OPEN — decision |
| P1 | NEW-ENC-001 | Encounter rules D1/D2 need clinical-owner sign-off (R-25) | Clinical owner | BLOCKED |
| P1 | R-24 / 3b-10 | Device BFCache/Home Screen/airplane-mode cases | QA with devices | BLOCKED |
| P2 | LEG-MED-001..005 | Patient medical file | Clinical owner + counsel + DPIA | BLOCKED |
| P2 | LEG-HOME-001, LEG-INT-001 | Home visits, maps | Owner + vendor/privacy review | BLOCKED |
| P2 | LEG-PAY-001, LEG-INST-001 | Payments, installments | Owner + gateway/partner + counsel | BLOCKED |
| P2 | TGT-GAP-10, TGT-GAP-11 | Admin booking status filter; schedule busy state | Eng | OPEN (low) |
| P2 | LEG-PROMO-001, LEG-PROF-003, LEG-CALL-002, LEG-SUB-001, LEG-ART-001, LEG-BOOK-003 | Legacy minor/non-functional features | — | Deferred (approved in `docs/legacy-parity.md`) |
