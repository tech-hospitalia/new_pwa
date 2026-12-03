-- Synthetic pilot-scale data for tenant A in the disposable hl_perf clone (never hl_dev/hl_test).
\set ON_ERROR_STOP on
SET session_replication_role = replica; -- bulk load: skip row triggers (audit chain); constraints still apply
INSERT INTO app.providers (tenant_id, display_name_ar, display_name_en, status)
  SELECT '0a0a0a0a-0000-4000-8000-00000000000a', 'د. أداء ' || g, 'Dr. Perf ' || g, 'approved' FROM generate_series(1, 20) g;
WITH u AS (INSERT INTO app.users (idp_issuer, idp_subject) SELECT 'perf-local', 'perf-' || g FROM generate_series(1, 2000) g RETURNING id)
INSERT INTO app.patients (tenant_id, user_id, given_name, family_name) SELECT '0a0a0a0a-0000-4000-8000-00000000000a', id, 'Perf', 'Patient' || row_number() OVER () FROM u;
WITH p AS (SELECT id, row_number() OVER (ORDER BY id) - 1 AS pi FROM app.providers WHERE display_name_en LIKE 'Dr. Perf %'),
     pt AS (SELECT id, user_id, row_number() OVER (ORDER BY id) - 1 AS ti FROM app.patients WHERE given_name = 'Perf'),
     s AS (SELECT g AS slot, date_trunc('day', now()) - interval '300 days' + (g / 16) * interval '1 day' + interval '8 hours' + (g % 16) * interval '30 minutes' AS ts
           FROM generate_series(0, 4999) g)
INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, branch_id, starts_at, ends_at, status, hold_expires_at, price_minor, tax_minor, currency, cancellation_hours, created_by)
SELECT '0a0a0a0a-0000-4000-8000-00000000000a', pt.id, p.id, 'a5e10001-0000-4000-8000-000000000001', app.default_branch_uuid('0a0a0a0a-0000-4000-8000-00000000000a'),
  s.ts, s.ts + interval '30 minutes',
  (CASE WHEN s.ts >= now() THEN (CASE WHEN (s.slot * 20 + p.pi) % 200 = 0 THEN 'slot_held' ELSE 'confirmed' END)
        WHEN (s.slot * 20 + p.pi) % 100 < 85 THEN 'completed' WHEN (s.slot * 20 + p.pi) % 100 < 95 THEN 'cancelled'
        WHEN (s.slot * 20 + p.pi) % 100 < 99 THEN 'no_show' ELSE 'expired' END)::app.booking_status,
  CASE WHEN s.ts >= now() AND (s.slot * 20 + p.pi) % 200 = 0 THEN now() - interval '1 hour' END,
  50000, 0, 'EGP', 24, pt.user_id
FROM s CROSS JOIN p JOIN pt ON pt.ti = ((s.slot * 20 + p.pi) % 2000);
SET session_replication_role = origin;
ANALYZE;
SELECT status, count(*) FROM app.bookings WHERE tenant_id = '0a0a0a0a-0000-4000-8000-00000000000a' GROUP BY 1 ORDER BY 1;
