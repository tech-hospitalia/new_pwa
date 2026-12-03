#!/usr/bin/env bash
# AT16 local restore drill (synthetic hl_test only; NOT a staging drill). Dumps hl_test, restores it into a separate
# database, then compares: per-tenant row counts of every tenant-owned table, total counts of every app table, FORCE RLS
# flags, foreign keys (restored constraints must validate), and the audit hash chain. Prints timings; drops the drill DB.
# Credentials come from .env and are never printed. Exit 0 = restore matches; 1 = mismatch; 2 = setup problem.
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a; [ -f .env ] && . ./.env; set +a
SRC="${TEST_MIGRATION_DATABASE_URL:?TEST_MIGRATION_DATABASE_URL required}"
case "$SRC" in */hl_test|*/hl_test\?*) ;; *) echo "refusing: source is not hl_test" >&2; exit 2 ;; esac
DRILL_DB=hl_restore_drill
DRILL="${SRC%/hl_test*}/${DRILL_DB}"
WORK="$(mktemp -d)"
admin() { if [ -n "${PG_SUPERUSER_URL:-}" ]; then psql "$PG_SUPERUSER_URL" -qtAc "$1"; else su postgres -c "psql -qtAc \"$1\""; fi; }
cleanup() { admin "DROP DATABASE IF EXISTS ${DRILL_DB}" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

t0=$(date +%s)
pg_dump -Fc --no-comments "$SRC" -f "$WORK/hl_test.dump"
t1=$(date +%s)
admin "DROP DATABASE IF EXISTS ${DRILL_DB}" >/dev/null
admin "CREATE DATABASE ${DRILL_DB} OWNER hl_migrator" >/dev/null
# Restore as the database administrator: object ownership (hl_definer functions) cannot be reassigned by hl_migrator.
chmod 755 "$WORK"; chmod 644 "$WORK/hl_test.dump"
if [ -n "${PG_SUPERUSER_URL:-}" ]; then pg_restore --exit-on-error -d "${PG_SUPERUSER_URL%/*}/${DRILL_DB}" "$WORK/hl_test.dump"
else su postgres -c "pg_restore --exit-on-error -d ${DRILL_DB} $WORK/hl_test.dump"; fi
t2=$(date +%s)

COUNTS_SQL="SELECT string_agg(line, E'\n' ORDER BY line) FROM (
  SELECT format('%s|%s', c.relname, (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM app.%I', c.relname), false, true, '')))[1]::text) AS line
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app' AND c.relkind = 'r') s"
TENANT_SQL="SELECT string_agg(line, E'\n' ORDER BY line) FROM (
  SELECT format('%s|%s', c.table_name, (xpath('/row/v/text()', query_to_xml(format(
    'SELECT coalesce(string_agg(t || ''='' || n, '','' ORDER BY t), '''') AS v FROM (SELECT coalesce(tenant_id::text, ''-'') t, count(*) n FROM app.%I GROUP BY 1) x', c.table_name), false, true, '')))[1]::text) AS line
  FROM information_schema.columns c WHERE c.table_schema = 'app' AND c.column_name = 'tenant_id'
    AND c.table_name IN (SELECT relname FROM pg_class WHERE relkind = 'r')) s"
RLS_SQL="SELECT string_agg(format('%s|%s|%s', relname, relrowsecurity, relforcerowsecurity), E'\n' ORDER BY relname)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'app' AND c.relkind = 'r'"
FK_SQL="SELECT count(*) FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'app' AND c.contype = 'f' AND NOT c.convalidated"

fail=0
for check in COUNTS TENANT RLS; do
  sql_var="${check}_SQL"
  a="$(psql "$SRC" -qtAc "${!sql_var}")"; b="$(psql "$DRILL" -qtAc "${!sql_var}")"
  if [ "$a" == "$b" ]; then echo "PASS ${check}: $(echo "$a" | wc -l) lines identical"; else echo "FAIL ${check}"; diff <(echo "$a") <(echo "$b") | head -20; fail=1; fi
done
nv="$(psql "$DRILL" -qtAc "$FK_SQL")"; if [ "$nv" = "0" ]; then echo "PASS FK: all foreign keys validated"; else echo "FAIL FK: $nv not validated"; fail=1; fi
broken="$(psql "$DRILL" -qtAc "SELECT count(*) FROM app.verify_audit_chain()")"
if [ "$broken" = "0" ]; then echo "PASS AUDIT_CHAIN: intact after restore"; else echo "FAIL AUDIT_CHAIN: $broken broken chains"; fail=1; fi
tenants="$(psql "$DRILL" -qtAc "SELECT count(*) FROM app.tenants")"
echo "tenants_restored=${tenants} dump_seconds=$((t1-t0)) restore_seconds=$((t2-t1)) total_seconds=$(( $(date +%s)-t0 ))"
exit $fail
