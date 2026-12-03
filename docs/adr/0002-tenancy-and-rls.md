# ADR-0002: Pooled tenancy with PostgreSQL FORCE RLS

- Status: accepted (2026-11-28) · Owner: security architect
- Context: CLAUDE.md §4 requires tenant-scoped rows, transaction-local context, FORCE RLS, non-owner runtime role and separate migration credentials.
- Decision:
  - Roles (created by superuser bootstrap `infra/db/bootstrap.sql`):
    `hl_migrator` (LOGIN, owns schema `app`, runs migrations), `hl_app` (LOGIN, NOBYPASSRLS, DML grants only),
    `hl_definer` (NOLOGIN, BYPASSRLS, owns narrowly scoped SECURITY DEFINER functions: host→tenant resolution and identity upsert).
  - Every tenant-owned table has `tenant_id uuid not null`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, policies on `app.current_tenant_id()`
    which reads `current_setting('app.tenant_id', true)`; missing context ⇒ NULL ⇒ zero rows.
  - The API sets context with `set_config('app.tenant_id', $1, true)` (transaction-local) inside `withTenant()`; no query runs outside it except the two definer functions.
  - Child tables reference parents with composite `(tenant_id, id)` foreign keys.
  - Dedicated-tenant mode reuses the same migrations against a separate database/credentials.
- Consequences: definer functions are the only RLS bypass and are reviewed individually; `search_path` pinned on each.
- Neither mode establishes compliance by itself.

## Amendment (2026-11-28): migration identity
FORCE RLS also applies to the table owner, which blocked provisioning and seeding. `hl_migrator` is therefore created with `BYPASSRLS`.
It is a separate, privileged operations credential used only for migrations, provisioning and seed jobs — never by the running API.
The runtime role `hl_app` remains NOBYPASSRLS, non-owner and DML-only; isolation tests always run as `hl_app`.
