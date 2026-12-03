# Database measurement — architecture revision batch 2 (2026-12-02)

ADR-0016 §3–6. Synthetic data only, in a disposable local database; never hl_dev, hl_test or any shared environment.

## Method
1. `createdb -O hl_migrator hl_perf`, then `pg_dump hl_test | psql hl_perf` (local superuser), so the clone has the same schema, roles
   and seed.
2. `gen.sql` adds ~100,000 synthetic bookings for tenant A (20 synthetic clinicians, 2,000 synthetic patients, ~300 days of history and
   a week ahead; mixed statuses and 19 stale holds), then `ANALYZE`. Row triggers are off for the bulk load only.
3. `measure.py [current|d3]` runs each production query five times through `EXPLAIN (ANALYZE, BUFFERS)` as `hl_app` with the real
   tenant context (`set_config('app.tenant_id'/'app.user_id', …, true)`, so RLS applies), each in its own rolled-back transaction, and
   reports the median. `d3` recreates the bookings `read` policy with scalar-subquery helper calls inside that same rolled-back
   transaction. After the experiment, migration 0016 was applied to `hl_perf` and `current` was measured again.

## Results (median of 5, ms)
| Query | Before | `d3` experiment | After migration 0016 |
|---|---|---|---|
| admin_list (first page) | 7.66 | 2.98 | 2.84 |
| admin_list_no_show (status filter) | 426.88 | 4.22 | 4.53 |
| admin_metrics_30d | 1128.18 | 7.09 | 7.19 |
| patient_past | 1.39 | 1.12 | 1.11 |
| provider_week | 0.33 | 0.38 | 0.36 |
| expire_stale_holds | 6.37 | 4.18 | 4.80 |

`plan-before-admin-metrics.txt`: the policy filter calls the three helpers for each of 13,540 rows (captured by restoring the pre-0016
`read` policy inside a rolled-back transaction on `hl_perf`, since 0016 was already applied there; 1,568 ms on that single run — the table
above gives the medians). An earlier copy of this file had been overwritten by the post-0016 re-measurement and showed the after-plan; it
was replaced before publishing. `plan-after-admin-metrics.txt`: four
InitPlans, the filter compares against their values.

Decision: D-3 applied to `app.bookings` (migration 0016). D-4 (hold expiry, ~5 ms), D-10 (pool, needs a load test) and D-9 (migration
safety) not applied — see ADR-0016.
