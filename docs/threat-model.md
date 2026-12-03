# Threat model (Phase 0 baseline)

Method: asset/trust-boundary mapping with STRIDE-style prompts. Baseline proposal: OWASP ASVS 5.0.0 Level 2 with risk-based L3
controls (ASVS text not re-read in this session — see vendor-verification.md). This is a design artifact, not a security assessment.

## Trust boundaries

```mermaid
flowchart LR
  B[Browser - patient/provider/admin] -->|HTTPS, tenant host| W[Next.js apps - BFF proxy]
  W -->|internal HTTP + X-Forwarded-Host from trusted proxy| A[NestJS API]
  A -->|runtime role hl_app, RLS| D[(PostgreSQL)]
  A -->|OIDC code + PKCE| I[IdP]
  A -.->|BLOCKED: server SDK| S[Stream Video]
  B -.->|BLOCKED: media via React SDK| S
  S -.->|signed webhooks| A
```

## Assets
Patient identity/profile, clinical encounters, bookings, consent ledger, audit trail, session tokens, tenant configuration and secrets,
provider credentials, Stream API secret (future), payment references (future).

## Prioritised threats → controls → tests

| # | Threat | Control | Test |
|---|---|---|---|
| T1 | Request for tenant B data from tenant A host (IDOR, ID guessing) | RLS + tenant from verified host only; opaque UUIDs; non-enumerating 404 | `rls-isolation`, `api-isolation` |
| T2 | Forged Host / X-Forwarded-Host | Trusted-proxy allowlist; reject conflicting/unknown hosts | `tenant-resolution` |
| T3 | Session from tenant A replayed on tenant B host | Host-only cookie; session row bound to tenant and checked under tenant RLS | `api-isolation` |
| T4 | Privilege escalation (patient self-assigns admin) | Membership INSERT policy only allows self `patient`; role grants via audited admin path | `rls-isolation` |
| T5 | Missing tenant context in pooled connection | `set_config(..., true)` transaction-local; NULL context → zero rows; pool-reuse test | `rls-isolation` |
| T6 | Runtime DB role abuse (DDL, BYPASSRLS, audit tampering) | `hl_app` NOSUPERUSER NOBYPASSRLS, no DDL, audit INSERT-only + trigger | `rls-isolation` |
| T7 | CSRF on cookie-auth state changes | SameSite=Lax cookie + double-submit/Origin check on unsafe methods | `api-isolation` |
| T8 | OIDC flow attacks (code injection, state mix-up) | PKCE S256, state + nonce bound to tenant host in server-side auth request row, single-use; state also bound to the browser by a short-lived host-only cookie checked before the request is consumed (login CSRF, ADR-0013, QA-21) | `auth` E2E; `architecture-revision.test.ts` E-1 |
| T9 | Unauthorized video join / lobby bypass / recording | Phase 3: backend entitlement + Stream call-type permissions; currently feature disabled | blocked |
| T10 | Forged/duplicate webhooks | Phase 3: raw-body signature verification, dedupe table | blocked |
| T11 | PHI in logs/URLs/caches | Redacting logger, `Cache-Control: no-store`, no PHI in routes, no service worker | header assertions in `api-isolation` |
| T12 | Arbitrary CSS/HTML via tenant branding | Zod-validated tokens (hex colors, enumerated fonts), contrast check, no raw CSS | unit `tenant-config` |
| T13 | Supply-chain compromise | Lockfile, pinned exact versions, `pnpm audit` in CI, minimal deps | CI |

## Phase 2 additions

| # | Threat | Control | Test |
|---|---|---|---|
| T14 | Double booking via race or API bypass | `EXCLUDE USING gist` on provider and patient time ranges; holds validated against generated slots | `booking.test.ts` AT03 |
| T15 | Replayed/duplicated create requests | Idempotency keyed by tenant+actor+operation+key with request hash; advisory lock | `booking.test.ts` |
| T16 | Booking reassignment / price tampering by a party with UPDATE rights | Immutability trigger on identity and price snapshot | `booking.test.ts` |
| T17 | Definer function abuse (slots, worker, roles, notifications) | Each scoped to `current_tenant_id()`, `search_path` pinned, argument checks, EXECUTE only to `hl_app` | integration suites |
| T18 | Admin console exposed on patient domain; session reuse across surfaces | Surface per verified host; API areas routed by surface; sessions bound to tenant **and** surface | `api-isolation`, `workforce.spec.ts` |
| T19 | PHI in notifications/outbox | Payload = opaque IDs + instant; notifications store template keys; email/SMS suppressed | `outbox-workforce.test.ts` |

## Out of scope until later phases
Payments (P1), file uploads/malware scanning, notifications vendors, EHR/FHIR adapters, AI features (not approved).
