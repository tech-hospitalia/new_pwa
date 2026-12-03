# ADR-0016 — Database at pilot scale

Status: **proposed** (engineering, 2026-12-02, architecture revision) · Related: ADR-0002, D-23, D-33, R-08 ·
Findings: D-1, D-3, D-4, D-5, D-9, D-10, D-11

## Context
The schema is correctly tenant-scoped (FORCE RLS, composite keys, definer functions pinned to the tenant), but several paths cost more as
data grows. The worst was confirmed with a real plan: the audit-chain trigger looked up the chain head with
`tenant_id IS NOT DISTINCT FROM NEW.tenant_id`, which PostgreSQL cannot use as an index condition — a sequential scan and sort of the whole
`audit_events` table on every audited write, while holding the tenant's chain lock (5,895 rows in the test database: Seq Scan + Sort).

## Decision
Applied in batch 1 (migration `0015_architecture_revision.sql`; same behaviour, cheaper):
1. **Indexable audit-chain lookup (D-1).** Two branches, `tenant_id = NEW.tenant_id` and `tenant_id IS NULL`, both served by a backward
   scan of `audit_events_chain` that stops after one row. Chain semantics are unchanged (the existing chain-verification tests pass).
2. **Missing indexes (D-11):** `bookings (tenant_id, starts_at DESC, id DESC)` for the admin list and metrics;
   `booking_status_events (tenant_id, booking_id)`; `availability_rules (tenant_id, provider_id)`; `sessions (expires_at)` and
   `idempotency_keys (created_at)` for the purge jobs.

Measured in batch 2 (2026-12-02) on `hl_perf`, a disposable copy of `hl_test` with ~100,000 synthetic bookings for tenant A (20 extra
synthetic clinicians, 2,000 synthetic patients, ~300 days of history and a week ahead). Each production query ran five times through
`EXPLAIN ANALYZE` as `hl_app` with the real tenant context (RLS active); medians:

| Query | Before | D-3 applied (migration 0016) |
|---|---|---|
| Admin 30-day metrics (`GET /admin/metrics`) | 1,128 ms | 7.2 ms |
| Admin bookings list, status filter `no_show` | 427 ms | 4.5 ms |
| Admin bookings list, first page | 7.7 ms | 2.8 ms |
| Patient past appointments | 1.4 ms | 1.1 ms |
| Clinician week | 0.33 ms | 0.36 ms |
| `app.expire_stale_holds()` in a hold | 6.4 ms | 4.8 ms |

The plan showed why: the policy filter `patient_id = app.current_patient_id() OR provider_id = app.current_provider_id() OR app.has_role(...)`
ran for each of 13,540 rows (SECURITY DEFINER SQL functions are not inlined). The admin metrics endpoint already exceeded the 500 ms API
target at this size, and would approach the 5 s statement timeout at a few hundred thousand bookings.

3. **Evaluate RLS helper calls once per statement (D-3) — applied to `app.bookings` in batch 2.** Migration
   `0016_rls_initplan_bookings.sql` recreates the `read` and `update_visible` policies with each helper as a scalar subquery
   (`(SELECT app.current_patient_id())`), which the planner runs once per statement (InitPlan). Same functions and arguments; the request's
   tenant and user are transaction-local and fixed, so access is unchanged — the RLS and API isolation suites and the full E2E suite are the
   semantic check. Other tables use the same pattern; they are changed only when a measurement shows the need (candidates: `patients`,
   `encounters`, `booking_status_events`).
4. **Expire only the holds that matter (D-4) — not applied.** Measured at 4–6 ms per hold (the partial index `bookings_held` already serves
   it), so there is no speed case. The concurrency argument (a tenant-wide write inside every booking transaction) stands on its own and
   needs a contention test, not a timing; kept proposed.
5. **Pool and request overhead (D-10) — not applied.** Not a query cost this measurement can show; it needs a load test against a
   production-shaped pool and RDS limit. Kept proposed.
6. **Safer migrations (D-9) — not a speed change;** kept proposed for the migration-runner work.

Held for Mohamed:
7. **Patient-search index (D-5).** `pg_trgm` GIN index on `given_name || ' ' || family_name`. Trigrams do not help 2-character queries,
   which D-33 allows — raising the minimum to 3 is an owner decision; the extension must also be allowed on the production database.
8. **Audit and outbox growth (D-11).** Retention/archiving for processed outbox rows and audit events (audit is tamper-evident evidence,
   so archiving needs a policy, not just a job).

## Alternatives considered
- D-1: a chain-head table `(tenant_id PK, last_seq, last_hash)` updated under a row lock — O(1) regardless of indexes, but a data-model
  change; kept as the fallback if (1) is not enough under load.
- D-5: full-text search or an external index — heavier than needed for name lookup.

## Evidence
`tests/integration/rls-initplan.test.ts` (D-3: both bookings policies wrap every helper call; the admin metrics plan filters on
InitPlan values — seen failing first, then passing after 0016); measurement script and plans kept with the batch 2 evidence.
`tests/integration/architecture-revision.test.ts` (D-1 trigger source and index plan; D-11 indexes); `audit-chain.test.ts` unchanged and
passing.
