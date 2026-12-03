# Developer onboarding

Read first: `CLAUDE.md` (build guide), `AGENTS.md` (guardrails), `docs/STATUS.md`, `docs/adr/`, `docs/architecture.md`.
This is a **synthetic demonstration environment**: no real patients, PHI, payments, notifications or production systems.

## 1. Prerequisites
- Node.js `>=22.12.0 <27` (`package.json` engines; Node 24 LTS upgrade open as R-09).
- pnpm 10.28.0 via corepack (`corepack enable`).
- PostgreSQL 16 with superuser access for the one-time bootstrap: either a local cluster (setup uses `su postgres -c psql`)
  or `infra/docker-compose.yml` plus `PG_SUPERUSER_URL=postgres://postgres:local-only@127.0.0.1:5432/postgres`.
  `psql` client must be on `PATH`.
- Playwright Chromium for E2E (`pnpm exec playwright install chromium`; CI uses image `mcr.microsoft.com/playwright:v1.63.0-noble`).

## 2. First setup
```bash
pnpm install --frozen-lockfile
pnpm setup:local     # infra/scripts/setup-local.sh
pnpm build
```
`setup:local` generates a git-ignored `.env` (mode 600) with random **local-only** credentials if none exists, runs
`infra/db/bootstrap.sql` for `hl_dev` and `hl_test` (roles `hl_migrator`, `hl_app`, `hl_worker`, `hl_definer`; extensions), builds the shared
packages, applies migrations to both databases as `hl_migrator` and seeds synthetic data. It is idempotent.
Never commit, print or paste `.env`; use `.env.example` as the template.

## 3. Running the dev stack
The API and IdP read configuration from the process environment (they do not load `.env` themselves). In each terminal:
```bash
set -a; . ./.env; set +a              # export without printing
node infra/dev-idp/src/server.js      # dev OIDC IdP on 127.0.0.1:4010 (refuses NODE_ENV=production)
pnpm --filter @hl/api dev             # NestJS API on 127.0.0.1:4000 (outbox worker in-process; OUTBOX_WORKER=off to disable)
# The worker connects as hl_worker via WORKER_DATABASE_URL (written to .env by `pnpm setup:local`, also for an older .env).
pnpm --filter @hl/patient-web dev     # :3000
pnpm --filter @hl/provider-web dev    # :3001
pnpm --filter @hl/admin-web dev       # :3002
```

| Surface | Hospitalia Demo (EG) | Saudi demo (SA) |
|---|---|---|
| Patient | http://hospitalia.localhost:3000 | http://saudi-demo.localhost:3000 |
| Provider | http://provider.hospitalia.localhost:3001 | http://provider.saudi-demo.localhost:3001 |
| Admin | http://admin.hospitalia.localhost:3002 | http://admin.saudi-demo.localhost:3002 |

`pending.hospitalia.localhost` is seeded as an **unverified** domain and must be rejected. Any other host returns 404.

Synthetic dev IdP accounts (allowlist in `infra/dev-idp/src/server.js`; any password):
`syn-patient-a`, `syn-patient-a2`, `syn-provider-a`, `syn-admin-a` (tenant A); `syn-patient-b`, `syn-admin-b` (tenant B);
`syn-patient-c` (E2E global setup deletes it before each run so first sign-in is exercised). Roles come from seeded memberships, not from the account name.

## 4. Scripts (repository root)
| Script | Does |
|---|---|
| `pnpm setup:local` | bootstrap roles/databases, migrate, seed (see §2) |
| `pnpm db:migrate` | apply pending migrations (`MIGRATION_DATABASE_URL`, as `hl_migrator`) |
| `pnpm db:seed` | synthetic seed |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | `tsc --noEmit` in every workspace package |
| `pnpm test` | Vitest `unit` project: `packages/*/src/**/*.test.ts`, `apps/*/src/**/*.test.ts` (includes OpenAPI drift test) |
| `pnpm test:integration` | Vitest `integration` project: `tests/integration/*.test.ts` against real PostgreSQL `hl_test`, run as `hl_app` |
| `pnpm test:e2e` | Playwright `tests/e2e/*.spec.ts`; starts IdP, API and production builds of the 3 apps (`pnpm build` first) |
| `pnpm build` | build all workspaces |
| `pnpm audit` | `pnpm audit --prod` |
| `pnpm --filter @hl/api openapi` | regenerate `docs/openapi.json` from Zod contracts |

CI: `.gitlab-ci.yml` (`checks`, `full-stack` with a PostgreSQL 16 service); `.github/workflows/ci.yml` for a possible mirror. No deploy stage.

## 5. Test layout
- `tests/integration/rls-isolation.test.ts` — runtime role attributes, RLS catalogue check, missing context, pool reuse, DDL denial.
- `tests/integration/api-isolation.test.ts` — tenant resolution, cross-tenant IDs, sessions, CSRF, headers, fail-closed routes.
- `tests/integration/booking.test.ts` — catalog, holds, AT03 concurrency, idempotency, immutability.
- `tests/integration/outbox-workforce.test.ts`, `surface-bypass.test.ts` — outbox/worker, provider/admin ops, surface gate.
- `tests/e2e/{auth,booking,branding,workforce}.spec.ts` — browser workflows incl. Arabic RTL, 320 px, keyboard, axe.
Record real command output in `docs/test-evidence/` (AGENTS.md rule 7). Mocks are allowed only in isolated unit tests.

## 6. Adding a migration safely
1. Create the next numbered file, e.g. `infra/db/migrations/0006_<topic>.sql` (name must match `^\d{4}_[a-z0-9_]+\.sql$`).
   Files run in lexical order as `hl_migrator`, each in its own transaction.
2. **Never edit an applied migration.** `apps/api/src/db/migrate.ts` stores a SHA-256 checksum per file in
   `public.schema_migrations` and aborts with `checksum mismatch` if an applied file changed. Fix mistakes with a new migration.
3. Migrations are forward-only (no down files). Prefer additive, backward-compatible changes (expand → migrate → contract) so the
   previous app version keeps working during a rollback (see `docs/runbooks/release-rollback.md`).
4. New `SECURITY DEFINER` functions need an ADR; set `search_path = pg_catalog`, scope to `app.current_tenant_id()`,
   `ALTER FUNCTION ... OWNER TO hl_definer`, `REVOKE ALL ... FROM PUBLIC`, `GRANT EXECUTE` only to the role that needs it.
5. Run `pnpm db:migrate` (dev). `pnpm test:integration` and `pnpm test:e2e` apply migrations and seed to `hl_test` in their global setup
   (they refuse any database not named `hl_test`).

## 7. Adding a tenant-owned table (checklist)
- `tenant_id uuid NOT NULL REFERENCES app.tenants(id)`; `UNIQUE (tenant_id, id)` if children will reference it; children use
  composite `FOREIGN KEY (tenant_id, parent_id) REFERENCES app.parent(tenant_id, id)`.
- `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` **and** `FORCE ROW LEVEL SECURITY`.
- Policies per command using `tenant_id = app.current_tenant_id()` plus ownership/role (`app.current_user_id()`, `app.has_role(...)`).
- Grant `hl_app` only the DML it needs (column-level UPDATE where possible); no grants to PUBLIC.
- The catalogue test in `tests/integration/rls-isolation.test.ts` ("every app table with tenant_id has RLS enabled and forced")
  fails automatically if FORCE RLS is missing. Also add cross-tenant read/write tests for the new resource.
- Runtime code queries it only inside `Database.withTenant()`.

## 8. Guardrails (from AGENTS.md)
1. Greenfield only — no legacy Hospitalia code, data or credentials.
2. Synthetic data and sandbox services only; never deploy.
3. No secrets in commits, logs, prompts, client bundles or test output.
4. Tenant isolation is a release blocker: `tenant_id`, FORCE RLS and a test for every tenant-owned table; `withTenant()` only.
5. Never disable failing tests, type checks, lint rules or security controls. Parameterized SQL only.
6. Blocked integrations stay disabled server-side; never simulate success (no fake Stream tokens or payment confirmations).
7. Before ending a session update `docs/STATUS.md`, requirement statuses and test evidence with real output.
