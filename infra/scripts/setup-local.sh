#!/usr/bin/env bash
# Reproducible local setup: generates .env with random LOCAL-ONLY credentials, bootstraps roles and the
# hl_dev / hl_test databases, applies migrations and the synthetic seed.
# Superuser access: set PG_SUPERUSER_URL (e.g. CI service container); otherwise uses `su postgres -c psql` locally.
set -euo pipefail
cd "$(dirname "$0")/../.."

PGHOST_ADDR="${PGHOST_ADDR:-127.0.0.1}"
PGPORT_NUM="${PGPORT_NUM:-5432}"

rand() { node -e "process.stdout.write(require('crypto').randomBytes($1).toString('base64url'))"; }

if [[ ! -f .env ]]; then
  MIG_PW="$(rand 24)"; APP_PW="$(rand 24)"
  {
    echo "DATABASE_URL=postgres://hl_app:${APP_PW}@${PGHOST_ADDR}:${PGPORT_NUM}/hl_dev"
    echo "MIGRATION_DATABASE_URL=postgres://hl_migrator:${MIG_PW}@${PGHOST_ADDR}:${PGPORT_NUM}/hl_dev"
    echo "TEST_DATABASE_URL=postgres://hl_app:${APP_PW}@${PGHOST_ADDR}:${PGPORT_NUM}/hl_test"
    echo "TEST_MIGRATION_DATABASE_URL=postgres://hl_migrator:${MIG_PW}@${PGHOST_ADDR}:${PGPORT_NUM}/hl_test"
    echo "AUTH_ISSUER=http://127.0.0.1:4010"
    echo "AUTH_CLIENT_ID=hl-api-dev"
    echo "AUTH_CLIENT_SECRET=$(rand 32)"
    echo "SESSION_SECRET=$(rand 48)"
    echo "TRUSTED_PROXY_IPS=127.0.0.1,::1,::ffff:127.0.0.1"
    echo "TRUSTED_INGRESS_HOPS=1"
    echo "COOKIE_INSECURE_DEV=true"
    echo "API_PORT=4000"
    echo "API_INTERNAL_URL=http://127.0.0.1:4000"
    echo "PG_MIGRATOR_PW=${MIG_PW}"
    echo "PG_APP_PW=${APP_PW}"
  } > .env
  chmod 600 .env
  echo "generated .env (local-only random credentials)"
fi

# Outbox worker identity (R-20). Also added to an existing .env created before it existed; other values untouched.
if ! grep -q '^PG_WORKER_PW=' .env; then
  WORKER_PW="$(rand 24)"
  {
    echo "PG_WORKER_PW=${WORKER_PW}"
    echo "WORKER_DATABASE_URL=postgres://hl_worker:${WORKER_PW}@${PGHOST_ADDR}:${PGPORT_NUM}/hl_dev"
    echo "TEST_WORKER_DATABASE_URL=postgres://hl_worker:${WORKER_PW}@${PGHOST_ADDR}:${PGPORT_NUM}/hl_test"
  } >> .env
  echo "added worker credentials to .env"
fi

set -a; source .env; set +a

psql_super() {
  if [[ -n "${PG_SUPERUSER_URL:-}" ]]; then psql "$PG_SUPERUSER_URL" "$@";
  else su postgres -c "psql $(printf '%q ' "$@")"; fi
}

for db in hl_dev hl_test; do
  psql_super -q -v db="$db" -v migrator_pw="$PG_MIGRATOR_PW" -v app_pw="$PG_APP_PW" -v worker_pw="$PG_WORKER_PW" -f infra/db/bootstrap.sql
done

pnpm -r --filter './packages/*' build >/dev/null
MIGRATION_DATABASE_URL="$MIGRATION_DATABASE_URL" pnpm --filter @hl/api db:migrate
MIGRATION_DATABASE_URL="$TEST_MIGRATION_DATABASE_URL" pnpm --filter @hl/api db:migrate
pnpm --filter @hl/api db:seed
echo "local setup complete"
