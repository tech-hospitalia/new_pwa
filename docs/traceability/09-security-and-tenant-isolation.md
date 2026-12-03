# 09 — Security and tenant-isolation validation

Scope: intended-role assertions with synthetic fixtures and code/configuration review. No vulnerability reproduction, exploit
development, fuzzing or active scanning was performed (owner scope, 2026-11-30). Full risk register: `docs/risks.md`.

## Automated isolation and authorization evidence
| Control | Test | Result |
|---|---|---|
| FORCE RLS, transaction-local tenant context, pool reuse, missing context | `tests/integration/rls-isolation.test.ts` | PASS |
| Cross-tenant ids/URLs/payloads denied without metadata leak (AT02) | `tests/integration/api-isolation.test.ts` | PASS |
| 26-row intended-role matrix (patient, clinician, scheduler, admin, anonymous, other tenant) | `tests/integration/qa-permission-matrix.test.ts` | PASS |
| Surface guard (case-variant paths, R-22) | `tests/integration/surface-bypass.test.ts` | PASS |
| Signed BFF→API forwarding (R-14) | `apps/api/src/http/internal-auth.test.ts` | PASS |
| Nonce CSP, no third-party origins (R-13) | `packages/web-bff/src/security.test.ts`; `tests/e2e/branding.spec.ts` | PASS |
| Sign-out / tenant switch leaves no identity or cache (AT15) | `tests/e2e/auth.spec.ts` | PASS |
| Audit hash chain detects edits/deletions (R-08) | `tests/integration/audit-chain.test.ts` | PASS |
| Mission fixes: notification read scoped by `user_id` (GAP-03); profile edit own-only, strict payload (GAP-02); availability edit tenant-scoped + versioned (GAP-01) | `tests/integration/parity-gaps.test.ts`; `outbox-workforce.test.ts` | PASS |

## Findings
| ID | Severity | Finding | Status |
|---|---|---|---|
| R-27 / QA-01 | High | Sign-in throttling keyed on the TCP peer (the BFF), so all users of a tenant share one 20/min bucket | **FAIL** (code review). Not fixed: owner authorization required. Options in `docs/qa/defect-register.md` |
| QA-02 | Medium | Availability throttling has the same root cause | Open with R-27 |
| R-11 | High | Workforce MFA unverified (dev IdP) | BLOCKED (production IdP) |
| R-24 | High | Real BFCache/Home Screen privacy not verifiable by Playwright | BLOCKED (devices) |
| NEW-DEF-BOOK-01 | Medium (availability) | Deadlock under concurrent booking writes returned 500 | Fixed `79b3bf2`, regression test |

Legacy security patterns (client-supplied subject ids, client price, JS-readable tokens, unsanitised HTML, third-party scripts)
are absent from the target (`02-legacy-feature-inventory.md`, "Legacy security and quality observations").

No HIPAA, PDPL, Egyptian Law 151/2020 or other compliance is claimed. Counsel review (V-03), DPIA and an independent penetration
test are outstanding.
