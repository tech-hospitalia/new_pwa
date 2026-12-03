# Runbook: PostgreSQL backup and restore (pooled tenancy)

Status: **procedure draft, not yet verified.** The AT16 restore drill has **not been executed** (`docs/requirements.md`: AT16 not-run;
`infra/scripts/restore-drill.sh` is planned for Phase 5 and does not exist yet). No production or staging database exists.
Use only synthetic databases (`hl_dev`, `hl_test`, or a scratch copy).

Targets (proposed in CLAUDE.md §9, **not measured**): RPO ≤ 15 min, RTO ≤ 4 h. A logical `pg_dump` alone cannot meet a 15-minute RPO
unless run that often; the pilot design (planned) needs continuous WAL archiving / managed point-in-time recovery, encrypted backups
in the tenant's data region, and backup deletion rules aligned with retention. None of that is provisioned.

## 1. What a backup must contain
- Schema `app` (tables, policies, FORCE RLS flags, triggers, `SECURITY DEFINER` functions and their owner `hl_definer`), grants to `hl_app`.
- `public.schema_migrations` (name + checksum) so the migration runner recognises applied files.
- **Not** in a database dump: cluster roles (`hl_migrator`, `hl_app`, `hl_worker`, `hl_definer`) and their passwords. These are recreated by
  `infra/db/bootstrap.sql` before restoring. Passwords come from the secret store (locally: the generated `.env`; never print it).

## 2. Backup (logical)
Run as `hl_migrator` (owns the database and schema, has BYPASSRLS so `pg_dump` can read all rows under FORCE RLS). Never as `hl_app`:
RLS would hide rows and `pg_dump` aborts or produces an incomplete dump.
```bash
# MIGRATION_DATABASE_URL exported from the secret store / local .env without echoing it
pg_dump --format=custom --no-password --file="backup-$(date -u +%Y%m%dT%H%M%SZ).dump" "$MIGRATION_DATABASE_URL"
pg_restore --list backup-*.dump > backup.toc     # record object list as evidence
sha256sum backup-*.dump > backup.sha256
```
- Capture per-tenant row counts at backup time (§4.1 query) and store them with the dump for reconciliation.
- A dump contains synthetic PHI-equivalent data: store encrypted, access-restricted, never in the repository or CI artifacts.
- Superuser alternative: `pg_dumpall --roles-only` captures role definitions; do not keep password hashes outside the secret store.

## 3. Restore into an empty database
1. Create roles and an empty database with the superuser bootstrap (idempotent):
   ```bash
   psql "$PG_SUPERUSER_URL" -v db=hl_restore -v migrator_pw="$PG_MIGRATOR_PW" -v app_pw="$PG_APP_PW" -v worker_pw="$PG_WORKER_PW" -f infra/db/bootstrap.sql
   ```
   This creates `hl_migrator`, `hl_app` (NOBYPASSRLS), `hl_worker` (NOBYPASSRLS; outbox worker, R-20), `hl_definer` (NOLOGIN), grants `hl_definer` to `hl_migrator`, creates the
   database owned by `hl_migrator`, revokes PUBLIC access and installs `pgcrypto` and `btree_gist`.
2. Restore **preserving ownership** (definer functions must remain owned by `hl_definer`; do not use `--no-owner`):
   ```bash
   pg_restore --exit-on-error --no-password --dbname="postgres://hl_migrator@<host>:<port>/hl_restore" backup-<ts>.dump
   ```
   - As `hl_migrator`: works only if every owner in the dump is `hl_migrator` or a role it is a member of (`hl_definer`). Extension
     statements may error because extensions already exist and are owned by the superuser; if so, restore with
     `--exit-on-error` removed and review every reported error, or use `pg_restore -L` with an edited TOC excluding extension entries.
     **Not yet verified** which variant is clean on PostgreSQL 16.
   - As superuser: simplest for a full-cluster restore; still never use `--disable-triggers` (the append-only and immutability
     triggers are security controls).
3. Do **not** run `pnpm db:seed` on a restored database. Run `pnpm db:migrate` only after the checks in §4 pass; it must report
   nothing to apply (or only migrations newer than the backup) and must not raise a checksum mismatch.
4. Point the API (`DATABASE_URL` as `hl_app`) at the restored database only after §4 passes.

## 4. Post-restore reconciliation (AT16)
Run as `hl_migrator` unless stated. Record command, timestamp, environment and output in `docs/test-evidence/`.

| # | Check | Pass criterion | AT16 aspect |
|---|---|---|---|
| 4.1 | Per-tenant row counts for every tenant-owned table | equal to counts captured at backup | counts |
| 4.2 | FK and composite `(tenant_id, …)` integrity | zero orphan rows; no child row whose `tenant_id` differs from its parent's | references, tenant boundaries |
| 4.3 | RLS still enabled **and forced** on all app tables with `tenant_id` plus `tenants`, `users` | all `true, true` | tenant boundaries |
| 4.4 | Runtime role attributes | `hl_app` and `hl_worker`: `rolsuper=false`, `rolbypassrls=false`; `hl_definer`: `rolcanlogin=false` | tenant boundaries |
| 4.5 | Definer function ownership | all `SECURITY DEFINER` functions in `app` owned by `hl_definer`, `search_path` set | tenant boundaries |
| 4.6 | Isolation as `hl_app` | `pnpm test:integration` against a restored **test** copy named `hl_test` passes (suites refuse other names) | tenant boundaries |
| 4.7 | Migration ledger | `public.schema_migrations` rows and checksums match the repository files at the backup's release | references |
| 4.8 | Authorized document access | **not applicable yet** — documents/object storage not implemented; must be added when F05 documents ship | document access |

Example queries:
```sql
-- 4.1 per-tenant counts (extend the list when tables are added)
SELECT 'bookings' AS t, tenant_id, count(*) FROM app.bookings GROUP BY tenant_id
UNION ALL SELECT 'consents', tenant_id, count(*) FROM app.consents GROUP BY tenant_id
UNION ALL SELECT 'memberships', tenant_id, count(*) FROM app.memberships GROUP BY tenant_id
UNION ALL SELECT 'audit_events', tenant_id, count(*) FROM app.audit_events GROUP BY tenant_id
ORDER BY 1, 2;

-- 4.2 example: booking whose provider belongs to another tenant (should be impossible with composite FKs)
SELECT b.id FROM app.bookings b LEFT JOIN app.providers p ON p.id = b.provider_id AND p.tenant_id = b.tenant_id
WHERE p.id IS NULL;

-- 4.3 same predicate as the catalogue test in tests/integration/rls-isolation.test.ts
SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'app' AND c.relkind = 'r'
  AND (EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
       OR c.relname IN ('tenants','users'))
  AND NOT (c.relrowsecurity AND c.relforcerowsecurity);   -- expect zero rows

-- 4.4
SELECT rolname, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname IN ('hl_app','hl_worker','hl_migrator','hl_definer');

-- 4.5
SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.proconfig
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'app' AND p.prosecdef;
```

## 5. Single-tenant restore in pooled mode
Not supported by this procedure. Restoring one tenant's rows into a shared database risks overwriting or exposing other tenants and
requires a reviewed, tenant-filtered export/import tool (**planned**, needs ADR). For dedicated deployments the whole database is that tenant's.

## 6. Drill record (to be completed when executed)
| Date (UTC) | Environment | Backup size / sha256 | Restore duration | §4 results | Executed by | Evidence file |
|---|---|---|---|---|---|---|
| — not yet executed — | | | | | | |
