"""Times production queries as hl_app with real tenant context (RLS active) on hl_perf. Median of 5 EXPLAIN ANALYZE runs.
With --variant d3, the bookings read policy is recreated with scalar-subquery helper calls inside the same rolled-back transaction."""
import re, statistics, subprocess, sys

A = '0a0a0a0a-0000-4000-8000-00000000000a'
ADMIN, PATIENT, PROVIDER = 'aaaa0003-0000-4000-8000-000000000003', 'aaaa0001-0000-4000-8000-000000000001', 'aaaa0002-0000-4000-8000-000000000002'
ADMIN_LIST = """SELECT b.id, b.status, b.starts_at, s.name_en, s.name_ar, p.display_name_en, p.display_name_ar, pt.given_name, pt.family_name
 FROM app.bookings b JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id
 JOIN app.providers p ON p.tenant_id = b.tenant_id AND p.id = b.provider_id JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id
 WHERE (%s::app.booking_status IS NULL OR b.status = %s) ORDER BY b.starts_at DESC, b.id DESC LIMIT 51"""
SELECT_B = """SELECT b.id, b.status, b.starts_at, b.version, s.name_en, p.display_name_en, br.name_en FROM app.bookings b
 JOIN app.services s ON s.tenant_id = b.tenant_id AND s.id = b.service_id JOIN app.providers p ON p.tenant_id = b.tenant_id AND p.id = b.provider_id
 JOIN app.patients pt ON pt.tenant_id = b.tenant_id AND pt.id = b.patient_id JOIN app.branches br ON br.tenant_id = b.tenant_id AND br.id = b.branch_id"""
QUERIES = {
  'admin_list': (ADMIN, ADMIN_LIST % ('NULL', 'NULL')),
  'admin_list_no_show': (ADMIN, ADMIN_LIST % ("'no_show'", "'no_show'")),
  'admin_metrics_30d': (ADMIN, "SELECT status::text, count(*) FROM app.bookings WHERE starts_at >= now() - interval '30 days' GROUP BY status"),
  'patient_past': (PATIENT, SELECT_B + " WHERE b.patient_id = app.current_patient_id() AND (b.ends_at < now() OR b.status IN ('service_delivered','completed','cancelled','no_show','expired')) ORDER BY b.starts_at DESC, b.id DESC LIMIT 21"),
  'provider_week': (PROVIDER, "SELECT b.id FROM app.bookings b WHERE b.provider_id = app.current_provider_id() AND b.status IN ('confirmed','checked_in','in_progress','service_delivered','completed','no_show') AND b.starts_at >= now() - interval '7 days' AND b.starts_at < now() ORDER BY b.starts_at, b.id"),
  'expire_stale_holds': (PATIENT, "SELECT app.expire_stale_holds()"),
}
D3 = """DROP POLICY read ON app.bookings;
CREATE POLICY read ON app.bookings FOR SELECT USING (tenant_id = (SELECT app.current_tenant_id())
  AND (patient_id = (SELECT app.current_patient_id()) OR provider_id = (SELECT app.current_provider_id()) OR (SELECT app.has_role('scheduler', 'tenant_admin'))));
"""

def run(user, q, variant):
    sql = "BEGIN;\n" + (D3 if variant == 'd3' else '') + f"""SET LOCAL ROLE hl_app;
SELECT set_config('app.tenant_id', '{A}', true), set_config('app.user_id', '{user}', true);
EXPLAIN (ANALYZE, BUFFERS) {q};
ROLLBACK;\n"""
    out = subprocess.run(['su', 'postgres', '-c', 'psql -d hl_perf -X -q -v ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True)
    if out.returncode: sys.exit(out.stderr)
    return float(re.search(r'Execution Time: ([\d.]+) ms', out.stdout).group(1)), out.stdout

variant = sys.argv[1] if len(sys.argv) > 1 else 'current'
for name, (user, q) in QUERIES.items():
    times, plan = [], ''
    for _ in range(5):
        t, plan = run(user, q, variant)
        times.append(t)
    print(f"{variant:8} {name:22} median {statistics.median(times):9.2f} ms  (min {min(times):.2f}, max {max(times):.2f})")
    open(f"plan-{variant}-{name}.txt", 'w').write(plan)
