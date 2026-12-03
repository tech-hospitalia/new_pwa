#!/usr/bin/env bash
# R18 (D-70, D-71): container portability acceptance. For each service image it proves, without rebuilding between steps:
#   1. one multi-arch image index (linux/amd64 + linux/arm64) is built and pushed to a plain OCI registry (registry-neutral:
#      the open-source distribution registry, no cloud registry API);
#   2. that same digest is pulled and run on Docker for each architecture: correct arch, non-root, behaves as specified
#      (API fails closed without configuration; web apps answer /healthz with a safe configuration);
#   3. no secrets in layers: no proxy settings in the image config or history, the build CA is not in any layer, no .env files;
#   4. no AWS SDK (or any cloud SDK) in the shipped dependencies;
#   5. that same digest runs on Kubernetes (k3s): API pod fails closed, web pods become Ready on /healthz.
# ECS Fargate is the other target in R18; it runs as a separate step (docs/runbooks/fargate-proof.md), so it is reported as NOT RUN here, never as passed.
# KEEP_INDEXES_DIR=<dir> keeps the proven indexes as OCI layouts for that step (D-80 (4)).
# Synthetic configuration only. Everything runs locally and is removed at the end.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG="${CONTAINER_TAG:-portability}"
PLATFORMS="${PLATFORMS:-linux/amd64,linux/arm64}"
IMAGES="${IMAGES:-api patient-web provider-web admin-web}"
REGISTRY_IMAGE="registry@sha256:6c5666b861f3505b116bb9aa9b25175e71210414bd010d92035ff64018f9457e" # registry:3.0.0
PAUSE_IMAGE="rancher/mirrored-pause:3.10.2"                                                          # the pause image k3s v1.36.7 expects
K3S_IMAGE="rancher/k3s@sha256:554a006738a9a290295ac4bcd3c14ec850e75da3bec7b112da4131d5f9ab202f"   # v1.36.7-k3s1
ID="hlp-$$"
NET="$ID-net"
REG="$ID-registry"
K3S="$ID-k3s"
WEB_ENV=(-e API_INTERNAL_URL=http://127.0.0.1:4000 -e INTERNAL_PROXY_SECRET=container-check-only-secret-0123456789
  -e INTERNAL_PROXY_KEY_ID=k-check -e TRUSTED_INGRESS_HOPS=2)
# Where published ports are reached from this shell, and which address they bind to. Local Docker: 127.0.0.1. CI docker-in-docker: the
# daemon is another host (HOST_ADDR=docker, PUBLISH_ADDR=0.0.0.0). Registry pushes are done by the daemon, so they always use its 127.0.0.1.
HOST_ADDR="${HOST_ADDR:-127.0.0.1}"
PUBLISH_ADDR="${PUBLISH_ADDR:-127.0.0.1}"
META=$(mktemp -d)
fail() { echo "FAIL: $*" >&2; exit 1; }
cleanup() { rm -rf "$META"; docker rm -f "$REG" "$K3S" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT

BUILD_FLAGS=()
if [ -n "${HTTPS_PROXY:-}" ]; then
  BUILD_FLAGS+=(--network host --build-arg "HTTPS_PROXY=$HTTPS_PROXY" --build-arg "HTTP_PROXY=${HTTP_PROXY:-$HTTPS_PROXY}" --build-arg "NO_PROXY=${NO_PROXY:-}")
  [ -n "${BUILD_CA_FILE:-}" ] && BUILD_FLAGS+=(--secret "id=build_ca,src=$BUILD_CA_FILE")
fi

docker network create "$NET" >/dev/null
docker run -d --name "$REG" --network "$NET" --network-alias registry.local -p 127.0.0.1:0:5000 "$REGISTRY_IMAGE" >/dev/null
REG_PORT=$(docker port "$REG" 5000/tcp | awk 'NR == 1 { sub(/.*:/, ""); print }')
PUSH="127.0.0.1:$REG_PORT"

declare -A DIGEST
for img in $IMAGES; do
  if [ "$img" = api ]; then args=(-f infra/docker/api.Dockerfile); else args=(-f infra/docker/web.Dockerfile --build-arg "APP=$img"); fi
  docker buildx build -q "${BUILD_FLAGS[@]}" --platform "$PLATFORMS" "${args[@]}" -t "$PUSH/hl-$img:$TAG" --push --metadata-file "$META/$img.json" . >/dev/null \
    || fail "hl-$img does not build for $PLATFORMS"
  # The index digest comes from the builder itself (works when the Docker daemon is remote, e.g. CI docker-in-docker); that every
  # platform is really in the index is proved below by pulling and running each one by this digest.
  DIGEST[$img]=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["containerimage.digest"])' "$META/$img.json")
  [[ "${DIGEST[$img]}" =~ ^sha256:[0-9a-f]{64}$ ]] || fail "hl-$img: no index digest from the builder"
  echo "ok: hl-$img pushed as one index ${DIGEST[$img]} ($PLATFORMS)"
done

for img in $IMAGES; do
  ref="$PUSH/hl-$img@${DIGEST[$img]}"
  for p in ${PLATFORMS//,/ }; do
    want=${p#linux/}; [ "$want" = amd64 ] && want=x86_64; [ "$want" = arm64 ] && want=aarch64
    docker pull -q --platform "$p" "$ref" >/dev/null
    read -r arch uid < <(docker run --rm --platform "$p" --entrypoint sh "$ref" -c 'echo "$(uname -m) $(id -u)"')
    [ "$arch" = "$want" ] || fail "hl-$img@$p reports $arch"
    [ "$uid" != 0 ] || fail "hl-$img@$p runs as root"
    if [ "$img" = api ]; then
      out=$(docker run --rm --platform "$p" "$ref" 2>&1) && fail "hl-api@$p started without configuration"
      grep -q 'Invalid configuration (fail closed)' <<<"$out" || fail "hl-api@$p did not fail closed"
    else
      name="$ID-$img"
      docker run -d --rm --name "$name" --platform "$p" -p "$PUBLISH_ADDR:0:3000" "${WEB_ENV[@]}" "$ref" >/dev/null
      port=$(docker port "$name" 3000/tcp | awk 'NR == 1 { sub(/.*:/, ""); print }'); ok=""
      for _ in $(seq 1 120); do body=$(curl -sf "http://$HOST_ADDR:$port/healthz" || true); [[ "$body" == *'"status":"ok"'* ]] && { ok=1; break; }; sleep 0.5; done
      docker rm -f "$name" >/dev/null 2>&1 || true
      [ -n "$ok" ] || fail "hl-$img@$p does not answer /healthz"
    fi
  done
  # No secrets in layers: nothing proxy-shaped in config or history, the build CA is in no file, no .env files, no cloud SDK.
  meta=$(docker image inspect "$ref" --format '{{json .Config.Env}}'; docker history --no-trunc --format '{{.CreatedBy}}' "$ref")
  grep -qiE 'https?_proxy|no_proxy|build_ca=|secret' <<<"$meta" && fail "hl-$img config or history carries build-time settings"
  ca_probe=""
  # A distinctive line of the build CA (no pipe into head: under pipefail an early-closing reader would abort the script).
  # Only a certificate that is NOT a public root Node already embeds identifies the private build CA (public roots legitimately ship).
  [ -n "${BUILD_CA_FILE:-}" ] && ca_probe=$(node -e '
    const fs = require("node:fs"), tls = require("node:tls");
    const pub = new Set(tls.rootCertificates.map((c) => c.replace(/\s+/g, "")));
    const certs = fs.readFileSync(process.argv[1], "utf8").match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    const own = certs.find((c) => !pub.has(c.replace(/\s+/g, "")));
    if (own) console.log(own.split("\n").find((l) => l.length > 40 && !l.startsWith("-----")));' "$BUILD_CA_FILE")
  found=$(docker run --rm --entrypoint sh -e "P=$ca_probe" "$ref" -c '
    find / -xdev \( -name ".env" -o -name ".env.*" \) 2>/dev/null | grep -v "^/proc"
    find /app -xdev -type d \( -path "*/node_modules/@aws-sdk" -o -path "*/node_modules/aws-sdk" -o -path "*/node_modules/@google-cloud" -o -path "*/node_modules/@azure" -o -path "*/node_modules/@huaweicloud" \) 2>/dev/null
    [ -n "$P" ] && grep -rlF -- "$P" /app /etc /usr/local /home 2>/dev/null | head -3' || true)
  [ -z "$found" ] || fail "hl-$img ships something it must not: $found"
  echo "ok: hl-$img same digest runs on $PLATFORMS (arch, non-root, behaviour); no secrets in layers; no cloud SDK"
done

# D-80 (4): keep the proven image indexes. The registry above is deleted on exit, so KEEP_INDEXES_DIR=<dir> saves each proven index as an
# OCI image layout (every blob verified against its digest) plus digests.txt, for a later digest-preserving copy to the target registry
# (docs/runbooks/fargate-proof.md). Off by default: four multi-arch images are large, so CI does not keep them as artifacts.
if [ -n "${KEEP_INDEXES_DIR:-}" ]; then
  mkdir -p "$KEEP_INDEXES_DIR"
  : >"$KEEP_INDEXES_DIR/digests.txt.tmp"
  for img in $IMAGES; do
    python3 -I scripts/save-oci-layout.py --registry "http://$HOST_ADDR:$REG_PORT" --repo "hl-$img" --digest "${DIGEST[$img]}" \
      --ref "$TAG" --out "$KEEP_INDEXES_DIR/hl-$img" >/dev/null || fail "hl-$img: could not keep the proven index"
    echo "hl-$img ${DIGEST[$img]}" >>"$KEEP_INDEXES_DIR/digests.txt.tmp"
    echo "ok: hl-$img proven index kept as an OCI layout in $KEEP_INDEXES_DIR/hl-$img (${DIGEST[$img]})"
  done
  mv "$KEEP_INDEXES_DIR/digests.txt.tmp" "$KEEP_INDEXES_DIR/digests.txt"
fi

# Kubernetes: the very same digests, pulled from the same registry, no rebuild.
# K8S=0 skips this step (advisor 2026-12-03: the Kubernetes proof is DEFERRED to staging on real Kubernetes; the CI job sets K8S=0).
if [ "${K8S:-1}" = "0" ]; then
  echo "DEFERRED: Kubernetes run of the same digests — to staging on real Kubernetes (per-hospital target, D-81); not claimed."
  echo "NOT RUN HERE: ECS Fargate run of the same digests — a separate step (docs/runbooks/fargate-proof.md, AWS access per D-81); not claimed."
  echo "container portability check: Docker checks passed; Kubernetes deferred, Fargate not run here"
  exit 0
fi
# kubelet must be able to lower oom_score_adj for its pods; some sandboxed hosts (e.g. gVisor-style cloud sessions) forbid it even to root.
# Then this step cannot run here: it is reported BLOCKED with exit code 3 — never as passed. CI runners and developer machines can run it.
first=${IMAGES%% *}
probe=$(docker run --rm --privileged --entrypoint sh "$PUSH/hl-$first@${DIGEST[$first]}" -c 'echo -998 >/proc/self/oom_score_adj 2>/dev/null; cat /proc/self/oom_score_adj' 2>/dev/null || true)
if [ "$probe" != "-998" ]; then
  echo "BLOCKED: Kubernetes (k3s) run of the same digests — this host forbids lowering oom_score_adj, so kubelet cannot start pods here."
  echo "NOT RUN HERE: ECS Fargate run of the same digests — a separate step (docs/runbooks/fargate-proof.md, AWS access per D-81); not claimed."
  echo "container portability check: Docker checks passed; Kubernetes BLOCKED, Fargate not run here"
  exit 3
fi
mkdir -p "${TMPDIR:-/tmp}/$ID/images"
# Air-gapped k3s: its pause image is preloaded from the host (the k3s node itself needs no internet access).
docker pull -q "$PAUSE_IMAGE" >/dev/null
docker save --platform "linux/$(docker version -f '{{.Server.Arch}}')" -o "${TMPDIR:-/tmp}/$ID/images/pause.tar" "$PAUSE_IMAGE"
printf 'mirrors:\n  "registry.local:5000":\n    endpoint: ["http://registry.local:5000"]\n' >"${TMPDIR:-/tmp}/$ID/registries.yaml"
docker run -d --name "$K3S" --privileged --network "$NET" -v "${TMPDIR:-/tmp}/$ID/images:/var/lib/rancher/k3s/agent/images:ro" -v "${TMPDIR:-/tmp}/$ID/registries.yaml:/etc/rancher/k3s/registries.yaml:ro" \
  "$K3S_IMAGE" server --disable=traefik,metrics-server --kubelet-arg=fail-cgroupv1=false >/dev/null
k() { docker exec -i "$K3S" kubectl "$@"; }
kfail() { k describe pod "$1" 2>&1 | sed -n '/^Events:/,$p' | tail -8 >&2; fail "$2"; }
for _ in $(seq 1 60); do k get nodes 2>/dev/null | grep -q ' Ready' && break; sleep 2; done
k get nodes | grep -q ' Ready' || fail "k3s did not become ready"
for _ in $(seq 1 60); do k get serviceaccount default >/dev/null 2>&1 && break; sleep 2; done
for img in $IMAGES; do
  ref="registry.local:5000/hl-$img@${DIGEST[$img]}"
  if [ "$img" = api ]; then
    k run hl-api --image="$ref" --restart=Never >/dev/null
    for _ in $(seq 1 90); do phase=$(k get pod hl-api -o jsonpath='{.status.phase}'); [ "$phase" = Failed ] && break; sleep 2; done
    [ "$phase" = Failed ] || kfail hl-api "hl-api on k3s did not exit (phase $phase)"
    k logs hl-api | grep -q 'Invalid configuration (fail closed)' || fail "hl-api on k3s did not fail closed"
    pod=hl-api
  else
    k apply -f - >/dev/null <<EOF
apiVersion: v1
kind: Pod
metadata: { name: hl-$img }
spec:
  securityContext: { runAsNonRoot: true }
  containers:
    - name: web
      image: $ref
      env:
        - { name: API_INTERNAL_URL, value: "http://127.0.0.1:4000" }
        - { name: INTERNAL_PROXY_SECRET, value: "container-check-only-secret-0123456789" }
        - { name: INTERNAL_PROXY_KEY_ID, value: "k-check" }
        - { name: TRUSTED_INGRESS_HOPS, value: "2" }
      readinessProbe: { httpGet: { path: /healthz, port: 3000 }, periodSeconds: 2 }
EOF
    k wait --for=condition=Ready "pod/hl-$img" --timeout=180s >/dev/null || kfail "hl-$img" "hl-$img on k3s never became Ready"
    pod="hl-$img"
  fi
  running=$(k get pod "$pod" -o jsonpath='{.status.containerStatuses[0].imageID}')
  [[ "$running" == *"${DIGEST[$img]}" ]] || fail "hl-$img on k3s runs $running, not ${DIGEST[$img]}"
  echo "ok: hl-$img runs on Kubernetes (k3s) from the same digest ${DIGEST[$img]}"
done
rm -rf "${TMPDIR:-/tmp}/$ID"
echo "NOT RUN HERE: ECS Fargate run of the same digests — a separate step (docs/runbooks/fargate-proof.md, AWS access per D-81); not claimed."
echo "container portability check: all local checks passed"
