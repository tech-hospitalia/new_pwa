# White-label HealthTech platform (greenfield)

B2B2C platform for hospitals, polyclinics and home-healthcare operators (initial focus: Egypt, Saudi Arabia).
**Synthetic demonstration environment — not for real patient care.** No compliance certification is claimed.

## Documentation
| Topic | Where |
|---|---|
| Build guide and agent guardrails | `CLAUDE.md`, `AGENTS.md` |
| Current state, blockers, next steps | `docs/STATUS.md` |
| Architecture (diagrams, request flow, DB roles, domains) | `docs/architecture.md` |
| Developer onboarding | `docs/onboarding.md` |
| Decisions | `docs/adr/` (0001–0008) |
| Requirements ↔ acceptance tests | `docs/requirements.md` |
| Threat model · risks | `docs/threat-model.md` · `docs/risks.md` |
| API contract | `docs/openapi.json` (generated: `pnpm --filter @hl/api openapi`) |
| Runbooks: backup/restore, release/rollback, incidents | `docs/runbooks/` |
| UAT checklist · compliance responsibility matrix | `docs/uat-checklist.md` · `docs/compliance-responsibility-matrix.md` |
| Test evidence | `docs/test-evidence/` |

## Layout
```
apps/
  api/src/
    domains/<domain>/      one Nest module per bounded domain; index.ts is its public API (ADR-0008)
    http/                  host resolution, surface guard, sessions/CSRF middleware, errors, logging
    shared/                cursor, idempotency, validation helpers
    db/                    pool with transaction-local tenant context, migrations runner, synthetic seed
  patient-web/  provider-web/  admin-web/   Next.js apps: pages only; shell/BFF/CSP come from @hl/web-bff
packages/
  contracts/ (Zod API schemas)  domain/ (roles, state machines)  i18n/ (ar/en messages, formatting)
  tenant-config/ (validated branding)  ui/ (accessible primitives, theme)  web-bff/ (BFF proxy, shell, CSP)
  telemedicine/ (port only — Stream blocked)
infra/   db/ (bootstrap + migrations)  dev-idp/ (local OIDC, synthetic accounts)  scripts/
tests/   integration/ (real PostgreSQL)  e2e/ (Playwright)
```

## Prerequisites
Node ≥ 22.12 (CI uses Node 24), pnpm 10.28 (corepack), PostgreSQL 16 (local, or `infra/docker-compose.yml` with `PG_SUPERUSER_URL`).

## Setup and checks
```
pnpm install
pnpm setup:local      # .env with random local-only credentials, roles, hl_dev + hl_test, migrations, synthetic seed
pnpm build
pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e
```
Database identities: `DATABASE_URL` (request role `hl_app`), `WORKER_DATABASE_URL` (outbox worker `hl_worker`, required unless
`OUTBOX_WORKER=off`), `MIGRATION_DATABASE_URL` (`hl_migrator`, never used by the running API).

## Continuous integration
`.gitlab-ci.yml` (GitLab, primary): `checks` (lint, typecheck, unit, audit) and `full-stack` (PostgreSQL 16 service, setup,
integration, build, Playwright E2E). `.github/workflows/ci.yml` is kept for a possible GitHub mirror.

## Security model in one paragraph
The tenant comes only from a verified domain (forwarded headers trusted only from configured proxy IPs), and each API area
exists only on its own surface host (patient / provider / admin). Every request query runs as `hl_app` (no BYPASSRLS,
DML-only) inside a transaction that sets `app.tenant_id`/`app.user_id` locally; FORCE RLS makes missing context return
nothing. The outbox worker uses its own role `hl_worker`. Sessions are server-side, host-only cookies bound to tenant and
surface; unsafe requests need a CSRF token; pages use a per-request CSP nonce. Telemedicine and payments are disabled and
fail closed.
