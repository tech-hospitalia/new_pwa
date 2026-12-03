#!/usr/bin/env bash
# D-68 container slice: builds the four service images and smoke-checks them. Used locally and by the CI `containers` job.
# Checks per image: it builds; it runs as a non-root user; it contains no .env file, test data or source maps of secrets;
# API: every module loads and the app refuses to start without configuration (fail closed);
# web apps: the server starts with a safe production configuration and answers GET /healthz 200 (which never calls the API),
# and refuses to start with an unsafe one (D-51 (6)).
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="${CONTAINER_TAG:-local}"
# Build environments behind an egress proxy (e.g. this repository's cloud sessions) pass the proxy as Docker's predefined proxy build args
# (never persisted in an image) and its CA as a build secret (never stored). CI runners need neither.
BUILD_FLAGS=()
if [ -n "${HTTPS_PROXY:-}" ]; then
  BUILD_FLAGS+=(--network host --build-arg "HTTPS_PROXY=$HTTPS_PROXY" --build-arg "HTTP_PROXY=${HTTP_PROXY:-$HTTPS_PROXY}" --build-arg "NO_PROXY=${NO_PROXY:-}")
  [ -n "${BUILD_CA_FILE:-}" ] && BUILD_FLAGS+=(--secret "id=build_ca,src=$BUILD_CA_FILE")
fi
# Where published ports are reached from this shell (local: 127.0.0.1; CI docker-in-docker: HOST_ADDR=docker).
HOST_ADDR="${HOST_ADDR:-127.0.0.1}"
fail() { echo "FAIL: $*" >&2; exit 1; }

docker build -q "${BUILD_FLAGS[@]}" -f infra/docker/api.Dockerfile -t "hl-api:$TAG" . >/dev/null || fail "api image does not build"
for app in patient-web provider-web admin-web; do
  docker build -q "${BUILD_FLAGS[@]}" -f infra/docker/web.Dockerfile --build-arg APP="$app" -t "hl-$app:$TAG" . >/dev/null || fail "$app image does not build"
done

for img in api patient-web provider-web admin-web; do
  user=$(docker run --rm --entrypoint sh "hl-$img:$TAG" -c 'id -u')
  [ "$user" != "0" ] || fail "hl-$img runs as root"
  # Any .env file anywhere; our own test files and sources (third-party packages may publish their own tests — not ours to strip).
  leaked=$(docker run --rm --entrypoint sh "hl-$img:$TAG" -c 'find / -xdev \( -name ".env" -o -name ".env.*" \) 2>/dev/null | grep -v "^/proc"; find /app -xdev \( -name "*.test.ts" -o -name "*.spec.ts" -o -path "*/tests/e2e/*" -o -path "*/@hl/*/src/*" -o -path "/app/src/*" \) 2>/dev/null | awk "!/\/node_modules\// || /\/node_modules\/@hl\//" | head -5' || true)
  [ -z "$leaked" ] || fail "hl-$img contains files that must not ship: $leaked"
  echo "ok: hl-$img builds, non-root (uid $user), no .env or test files"
done

# API: all modules load; without configuration it exits non-zero naming the problem (never starts half-configured).
docker run --rm --entrypoint node hl-api:"$TAG" -e "import('./dist/create-app.js').then(()=>console.log('modules ok'))" | grep -q 'modules ok' || fail "api modules do not load"
set +e
out=$(docker run --rm hl-api:"$TAG" 2>&1); code=$?
set -e
[ $code -ne 0 ] && echo "$out" | grep -q 'Invalid configuration (fail closed)' || fail "api does not fail closed without configuration (exit $code)"
echo "ok: hl-api loads all modules and fails closed without configuration"

# Web apps: safe production configuration → /healthz 200; unsafe → exits non-zero.
for app in patient-web provider-web admin-web; do
  name="hl-check-$app-$$"
  docker run -d --rm --name "$name" -p 0:3000 \
    -e API_INTERNAL_URL=http://127.0.0.1:4000 -e INTERNAL_PROXY_SECRET=container-check-only-secret-0123456789 \
    -e INTERNAL_PROXY_KEY_ID=k-check -e TRUSTED_INGRESS_HOPS=2 "hl-$app:$TAG" >/dev/null
  port=$(docker port "$name" 3000/tcp | awk 'NR == 1 { sub(/.*:/, ""); print }')
  ok=""
  for _ in $(seq 1 40); do
    body=$(curl -sf "http://$HOST_ADDR:$port/healthz" || true)
    if [[ "$body" == *'"status":"ok"'* ]]; then ok=1; break; fi
    sleep 0.5
  done
  docker rm -f "$name" >/dev/null 2>&1 || true
  [ -n "$ok" ] || fail "$app does not answer /healthz"
  set +e
  docker run --rm -e API_INTERNAL_URL=http://api.example.internal:4000 "hl-$app:$TAG" >/dev/null 2>&1; code=$?
  set -e
  [ $code -ne 0 ] || fail "$app starts with an unsafe configuration"
  echo "ok: hl-$app serves /healthz with a safe configuration and refuses an unsafe one"
done
echo "container check: all passed"
