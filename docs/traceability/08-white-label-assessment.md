# 08 — White-label assessment

Legacy: single-brand Hospitalia app (hardcoded copy by service ids, CRA boilerplate manifest, one API base URL). No tenancy.
Target: B2B2C pooled tenancy with two synthetic tenants (A: Hospitalia Demo, EG/EGP/Africa/Cairo; B: fictional Saudi demo,
SAR/Asia/Riyadh), Arabic and English, per CLAUDE.md §4. Owner decision: multi-country (Saudi Arabia and Egypt).

| Capability | Evidence (tests at `79b3bf2`) | Result |
|---|---|---|
| Tenant resolved only from verified domains; unknown/conflicting host rejected (AT01) | `tests/e2e/branding.spec.ts`; `tests/integration/api-isolation.test.ts` | PASS |
| Per-tenant branding, legal copy, catalog, currency, timezone | `tests/e2e/branding.spec.ts`; `tests/integration/booking.test.ts` | PASS |
| Draft → contrast-gated publish → rollback, audited | `tests/integration/tenant-config.test.ts`; `tests/e2e/branding-admin.spec.ts` | PASS |
| Custom domains: claim, DNS TXT verification, revoke | `tests/integration/domains.test.ts` (fake resolver) | PASS (contract); real DNS/TLS NOT RUN |
| Per-tenant PWA manifest and icons | `tests/e2e/pwa.spec.ts` 3b-1 | PASS (Chromium); devices BLOCKED |
| Feature flags enforced server-side; blocked integrations off everywhere (GAP-04 fixed) | `tests/integration/parity-gaps.test.ts` GAP-04 | PASS |
| No arbitrary CSS/HTML/JS in tenant config | contracts (validated tokens only); `tenant-config.test.ts` | PASS |
| Tenant isolation (AT02): RLS, surface guard, role matrix | `rls-isolation.test.ts`, `api-isolation.test.ts`, `qa-permission-matrix.test.ts` | PASS |
| Hospitalia brand not hardcoded | tenant B renders its own brand; no Hospitalia strings outside seed/config | PASS (by test + inspection) |

**Score:** 6/6 white-label matrix rows pass automated checks; 5/6 have complete proof (NEW-WL-003 lacks real DNS/TLS).
Open: real tenant logos need authorization (R-26); TLS activation is a runbook step; dedicated-deployment mode is documented
(ADR-0002) but not exercised.
