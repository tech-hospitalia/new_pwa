# Architecture

Status: describes the repository as of 2026-11-30 (Phase 2 exit). Anything marked **planned** or **blocked** is not implemented.
Nothing is deployed; there is no staging or production environment. Decisions: `docs/adr/0001`–`0007`. Threats: `docs/threat-model.md`.

## 1. System context

```mermaid
flowchart LR
  P[Patient browser] --> PL[(White-label platform)]
  W[Workforce browser<br/>provider / scheduler / tenant admin] --> PL
  PL -->|OIDC code + PKCE| IDP[OIDC IdP<br/>dev: infra/dev-idp<br/>prod: not selected, V-02]
  PL -.->|BLOCKED, ADR-0005| ST[Stream Video]
  PL -.->|disabled, no approved vendor| PAY[Payment gateway]
  PL -.->|suppressed, no approved vendor| NOT[Email / SMS provider]
```

- Tenants are hospitals/polyclinics/home-care operators. Two synthetic tenants are seeded: `hospitalia` (EG) and `saudi-demo` (SA).
- All vendor integrations except the local dev IdP are disabled or blocked and fail closed server-side.

## 2. Containers

```mermaid
flowchart TB
  subgraph Browser
    B1[patient host<br/>hospitalia.localhost:3000]
    B2[provider host<br/>provider.hospitalia.localhost:3001]
    B3[admin host<br/>admin.hospitalia.localhost:3002]
  end
  subgraph Web["Next.js 16 App Router apps (one per surface)"]
    PW[apps/patient-web]
    VW[apps/provider-web]
    AW[apps/admin-web]
    BFF[packages/web-bff<br/>server helpers + same-origin /api/v1/* proxy<br/>header allowlist, redirects not followed]
  end
  subgraph API["apps/api — NestJS modular monolith, REST /api/v1"]
    MW[middleware: correlation → canonical path → no-store →<br/>tenant resolution → session loader → CSRF → surface guard]
    MOD[domain modules apps/api/src/domains/:<br/>identity, tenants, patients, catalog, scheduling, consent,<br/>notifications, provider, admin, audit, platform, telemedicine*, payments*]
    OB[outbox worker<br/>in-process, 5 s poll, SKIP LOCKED]
  end
  DB[(PostgreSQL 16<br/>schema app, FORCE RLS<br/>runtime role hl_app)]
  IDP[dev OIDC IdP<br/>oidc-provider, :4010]
  ST[Stream Video]:::blocked
  PAY[Payments]:::blocked
  NV[Email/SMS vendor]:::blocked

  B1 --> PW
  B2 --> VW
  B3 --> AW
  PW & VW & AW --> BFF
  BFF -->|X-Forwarded-Host = browser Host<br/>cookie, CSRF, Idempotency-Key| MW
  MW --> MOD
  MOD -->|withTenant tx| DB
  OB -->|claim_outbox / deliver_notification| DB
  MOD -->|OIDC RP| IDP
  MOD -.->|503 FEATURE_DISABLED| ST
  MOD -.->|503, fail closed| PAY
  OB -.->|channel suppressed| NV
  classDef blocked stroke-dasharray: 5 5,color:#888
```

`*` telemedicine and payment routes exist but always return `503 FEATURE_DISABLED` (ADR-0005; AT11 fail-closed scope).

Key properties (implemented in code):
- The browser talks only to its own tenant/surface host. The API has no CORS; it is reached same-origin through the BFF (ADR-0006).
- The API honours `X-Forwarded-Host` only from `TRUSTED_PROXY_IPS`; otherwise the socket's own Host is used (`apps/api/src/http/host.ts`).
  BFF→API trust is by peer IP only (R-14; mTLS or signed internal header **planned**).
- The API is the OIDC relying party; the browser never holds IdP tokens (ADR-0003). The dev IdP refuses `NODE_ENV=production`.
- The outbox worker runs inside the API process by default; `OUTBOX_WORKER=off` disables it for a separate worker process (R-18).
  It connects as its own DB role `hl_worker` via `WORKER_DATABASE_URL` and the API fails closed without it (R-20, migration 0006).
- Web pages get a per-request CSP nonce from the Next.js `proxy` (`packages/web-bff/src/proxy.edge.ts`); scripts never use
  `'unsafe-inline'` (R-13). Style attributes still allow inline styles for validated tenant colour tokens.

## 3. Request flow: tenant resolution, session and RLS transaction

```mermaid
sequenceDiagram
  participant Br as Browser
  participant BFF as Next.js BFF
  participant API as NestJS API
  participant PG as PostgreSQL (as hl_app)
  Br->>BFF: GET https://<tenant host>/api/v1/... (host-only session cookie)
  BFF->>API: forward allowlisted headers + X-Forwarded-Host
  API->>API: peer IP in TRUSTED_PROXY_IPS? else ignore forwarded headers; reject conflicting/invalid host (400, audited)
  API->>PG: tx (no tenant context): SELECT app.resolve_tenant_by_host(host)  [SECURITY DEFINER, verified domains only]
  PG-->>API: tenant_id, tenant_status, surface | no row
  alt unknown / unverified host
    API-->>Br: 404 (generic), denial audited
  else tenant not active (provisioning / suspended)
    API-->>Br: TENANT_UNAVAILABLE
  else path belongs to another surface
    API-->>Br: 404
  end
  API->>PG: BEGIN; set_config('app.tenant_id', $1, true); load session by token hash, tenant AND surface; COMMIT
  API->>API: unsafe method? Origin == tenant origin and X-CSRF-Token matches session
  API->>PG: BEGIN; set_config('app.tenant_id', t, true), set_config('app.user_id', u, true); domain queries; COMMIT
  Note over PG: FORCE RLS policies filter on app.current_tenant_id(); missing context ⇒ NULL ⇒ zero rows
  API-->>Br: response with Cache-Control: no-store
```

- Settings are transaction-local (`set_config(..., true)`), so a pooled connection never carries context to the next request
  (`apps/api/src/db/database.ts`; pool-reuse test in `tests/integration/rls-isolation.test.ts`).
- The tenant is never taken from a client-supplied ID. Cross-tenant IDs return non-enumerating 404s (`api-isolation.test.ts`).

## 4. Database roles

| Role | Attributes | Use |
|---|---|---|
| `hl_migrator` | LOGIN, BYPASSRLS, non-superuser, owns schema `app` and the databases | migrations, provisioning, seed, operator SQL. Never used by the running API (ADR-0002 amendment) |
| `hl_app` | LOGIN, NOBYPASSRLS, NOINHERIT, DML-only column/table grants | the API request path and all isolation tests; may only INSERT outbox events |
| `hl_worker` | LOGIN, NOBYPASSRLS, NOINHERIT | the outbox worker only: `claim_outbox()`, `expire_stale_holds_all()`, `booking_state()`, `deliver_notification()`, outbox processing columns; no access to patients, bookings or sessions (migration 0006) |
| `hl_definer` | NOLOGIN, BYPASSRLS | owns the narrowly scoped `SECURITY DEFINER` functions (host resolution, identity upsert, slots, holds expiry, outbox claim, notification delivery, role grants), each with pinned `search_path` |

Roles and extensions (`pgcrypto`, `btree_gist`) are created by the superuser bootstrap `infra/db/bootstrap.sql`; tables by migrations `infra/db/migrations/0001`–`0006`.

## 5. Bounded domains and data ownership

All tables live in schema `app`. "Tenant-owned" means `tenant_id NOT NULL`, ENABLE + FORCE RLS and composite `(tenant_id, id)` foreign keys where children reference parents.

| Domain | Tables | Tenant-owned | Writer (runtime) | Notes |
|---|---|---|---|---|
| Identity | `users`, `auth_requests`, `sessions`, `memberships` | `users` is a global identity (issuer, subject) with RLS visibility policy; others tenant-owned | `upsert_user_identity()` (definer); `hl_app` for sessions/auth requests; patient self-enrolment only as `patient` | Authorization comes only from memberships. Sessions bound to tenant **and** surface; only token hash stored |
| Tenants | `tenants`, `tenant_domains`, `tenant_config_versions` | yes (`tenants` row-scoped to itself) | `hl_migrator` only (provisioning/seed); `hl_app` read-only | Publish/preview/rollback UI and DNS/TLS domain verification **planned** (F01, Phase 4) |
| Patients | `patients` | yes | `hl_app` (self), staff read by policy | Minimum profile |
| Catalog / providers | `services`, `providers`, `provider_services`, `provider_credentials` | yes | tenant admin via `hl_app` policies | Only approved + verified clinicians are listed |
| Scheduling / bookings | `availability_rules`, `bookings`, `booking_status_events`, `idempotency_keys` | yes | `hl_app` with column-level UPDATE grants; `available_slots()`, `expire_stale_holds()`, `booking_state()` definers | Exclusion constraints prevent overlap; immutability trigger on identity and price snapshot |
| Consent | `consents` | yes | `hl_app` INSERT only | Append-only ledger (trigger rejects UPDATE/DELETE) |
| Notifications / outbox | `outbox_events`, `notifications` | yes | `hl_app` enqueues in the same transaction; `hl_worker` processes via `claim_outbox()` / `deliver_notification()` | Payloads are opaque IDs; email/SMS suppressed |
| Audit | `audit_events` | `tenant_id` nullable (platform-level denials such as unknown host) | `hl_app` INSERT only | No UPDATE/DELETE/TRUNCATE; hash chain and separate restricted storage **planned** (R-08) |
| Telemedicine, encounters, documents, payments, refunds | — | — | — | **not implemented** (Phase 3 / P1) |

Migration bookkeeping lives in `public.schema_migrations` (name + SHA-256 checksum).

### Code layout of the modular monolith

Each bounded domain is one folder and one Nest module under `apps/api/src/domains/<domain>/` (ADR-0008):
`platform`, `tenants`, `identity`, `patients`, `consent`, `catalog`, `scheduling`, `notifications`, `provider`, `admin`,
`telemedicine`, `payments`, `audit`. A domain's `index.ts` is its only public API; ESLint rejects deep imports into another
domain. Cross-cutting HTTP concerns live in `apps/api/src/http/`, generic helpers in `apps/api/src/shared/`, and the
global core module (config, database, OIDC) in `apps/api/src/create-app.ts`.

## 6. Deployment modes (design only — nothing is deployed)

| Mode | Design | State |
|---|---|---|
| Pooled | Many tenants in one database; isolation by FORCE RLS + transaction-local context + non-owner runtime role; one API/web deployment serving verified tenant hosts | Implemented and tested locally only |
| Dedicated | Same codebase and migrations against a separate database and credentials per tenant; may also need separate storage, Stream app/secret and regional hosting | **planned**, not exercised |

Neither mode establishes compliance by itself. Regional hosting, object storage, secret manager, observability, backups and IaC are **planned** before pilot (CLAUDE.md §3); none exists in this repository.
