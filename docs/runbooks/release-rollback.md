# Runbook: release and rollback

Status: **planned procedure.** No staging or production environment exists, CI has no deploy stage, and nothing has been released.
Any deployment requires explicit product-owner go-live authorization (CLAUDE.md §10, Phase 6) after the Phase 5 approvals
(security, accessibility, performance, restore drill, clinical UAT, compliance/vendor review). Until then this runbook applies to
merges into `main` and to local/CI verification only.

## 1. Release checklist
| # | Item | Evidence |
|---|---|---|
| 1 | CI green on the merge request: `checks` (lint, typecheck, unit, `pnpm audit --prod`) and `full-stack` (setup, integration, build, E2E) | pipeline link |
| 2 | Isolation suites pass (`rls-isolation`, `api-isolation`, `surface-bypass`); any cross-tenant failure blocks release | CI log |
| 3 | No unresolved high/critical security findings; risk register reviewed (`docs/risks.md`) | review note |
| 4 | Migrations reviewed by a second engineer: new numbered files only, no edits to applied files (checksum guard), FORCE RLS + policies + minimal grants on new tables, new definer functions covered by an ADR | MR review |
| 5 | Migrations are forward-only and backward-compatible with the previous app version (expand/contract): add columns nullable or with defaults, backfill separately, drop only in a later release | MR review |
| 6 | Feature flags default off and fail closed server-side; blocked features (telemedicine, payments, email/SMS) still return disabled responses | `api-isolation.test.ts` |
| 7 | `docs/openapi.json` regenerated (drift test passes); `docs/requirements.md` and `docs/test-evidence/` updated with real output | files |
| 8 | Backup taken and verified restorable before applying migrations to any shared environment (`backup-restore.md`) | drill record |
| 9 | Rollback owner and incident contact named for the release window | release note |

## 2. Release order (planned)
1. Backup (§1 item 8).
2. Apply migrations as `hl_migrator` (`pnpm db:migrate`), never with the runtime credential.
3. Deploy the API, then the three web apps. Previous app version must still work against the new schema (item 5).
4. Smoke checks: `/api/v1/health`, tenant resolution on each verified host, unknown host → 404, sign-in on each surface, catalog per tenant.
5. Watch error rates and audit denials for the agreed window (monitoring is **planned**, not provisioned).

## 3. Rollback
**Application rollback** (preferred): redeploy the previous build. Safe because migrations are backward-compatible. Disable a faulty feature
via its tenant feature flag (server-side) if a partial rollback is enough.

**Database rollback:** there are **no down-migrations**. Options, in order:
1. **Forward fix** — a new compensating migration (e.g. re-add a dropped grant, relax a constraint) reviewed like any migration.
2. **Restore** from the pre-release backup (`backup-restore.md`) if data was corrupted. This loses writes made after the backup;
   the data-loss window and affected tenants must be recorded as an incident (`incident-response.md`).
Never edit or delete rows in `public.schema_migrations` to "undo" a migration, and never disable RLS or triggers to repair data.

## 4. Incident hooks
- Any cross-tenant disclosure, RLS regression or authentication bypass found during or after release → SEV1 per
  `incident-response.md`; stop the rollout, contain first, then decide rollback.
- Failed migration: the runner wraps each file in a transaction and stops; fix forward with a new file. Do not hand-apply partial SQL.
- Record every rollback with timestamps, commands and results in `docs/test-evidence/` or the incident record.
