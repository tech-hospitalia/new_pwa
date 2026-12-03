# 11 — Remediation plan

Each step follows RED → ROOT CAUSE → GREEN → REFACTOR → REVIEW → REGRESSION → VERIFY, on its own branch, with no merge or
deploy without owner instruction. Items marked "decision" are not started until the owner answers.

| Order | Item | Prerequisite | First failing test to write | Exit evidence |
|---|---|---|---|---|
| 1 | R-27 / QA-01/02: key limits by the client address carried in the R-14-signed headers; per-account limit at the IdP | Owner authorization | Integration: two clients behind one BFF get independent buckets; forged client-address header ignored | Integration + unit green; load model recorded |
| 2 | Stream Video (F07, AT04–AT10, AT14) per CLAUDE.md §8 | Network to getstream.io, sandbox app, DPA review | Contract tests for `/telemedicine/*` entitlement; then real two-user sandbox call | Actual sandbox call evidence; negative access checks |
| 3 | Booking completion lifecycle (TGT-GAP-07) | Clinical/product rule for who marks delivered/completed | Integration: allowed transitions + stale-write rejection | Integration + E2E green; then rating (LEG-RATE-001) can be considered |
| 4 | Admin service editing (TGT-GAP-06) | Scope confirmation | Integration: versioned edit, bilingual validation | E2E admin flow |
| 5 | Provider invite (TGT-GAP-08) | Production IdP choice | Integration: invite token single-use, expiry, tenant-scoped | E2E onboarding without prior sign-in |
| 6 | Callback request (LEG-CALL-001) | Workflow decision | Integration: minimal fields, rate limit, scheduler visibility only | E2E |
| 7 | Legal texts (TGT-GAP-09) | Counsel-approved bilingual text | E2E: consent version matches published text | Counsel sign-off recorded |
| 8 | Device run sheet (3b-10, R-24) | Devices and testers | Manual sheet `docs/qa/manual/device-checks.md` | Signed run sheet |
| 9 | Low items (TGT-GAP-10/11) | — | E2E | green |

Explicitly not planned: legacy data migration, reproducing legacy security patterns, third-party chat/analytics.
