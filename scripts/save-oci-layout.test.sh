#!/usr/bin/env bash
# Test for scripts/save-oci-layout.py (D-80 (4): keep the proven image indexes). Needs Docker with buildx and arm64 emulation (binfmt), like
# the portability check. Builds a tiny two-platform index, pushes it to a throwaway plain OCI registry, saves it as an OCI image layout, and
# checks: the layout's index.json points at exactly the pushed index digest; every blob is present and its bytes hash to its name; both
# platforms are in the saved index; a corrupted blob served by the registry is refused (nothing half-written is left as a good layout).
set -euo pipefail
cd "$(dirname "$0")/.."
REGISTRY_IMAGE="registry@sha256:6c5666b861f3505b116bb9aa9b25175e71210414bd010d92035ff64018f9457e" # registry:3.0.0, as in the portability check
ID="hl-ocit-$$"
WORK=$(mktemp -d)
cleanup() { docker rm -f "$ID" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

docker run -d --name "$ID" -p "${HOST_ADDR_BIND:-127.0.0.1}:0:5000" "$REGISTRY_IMAGE" >/dev/null
PORT=$(docker port "$ID" 5000/tcp | awk 'NR == 1 { sub(/.*:/, ""); print }')
HOST="${HOST_ADDR:-127.0.0.1}:$PORT"
for _ in $(seq 1 50); do curl -fsS "http://$HOST/v2/" >/dev/null 2>&1 && break; sleep 0.2; done

printf 'FROM scratch\nCOPY marker /marker\n' >"$WORK/Dockerfile"
echo "oci-layout-test" >"$WORK/marker"
docker buildx build -q --platform linux/amd64,linux/arm64 --provenance=false -t "$HOST/hl-ocit:t" --push \
  --output "type=image,push=true,registry.insecure=true" --metadata-file "$WORK/meta.json" "$WORK" >/dev/null
DIGEST=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["containerimage.digest"])' "$WORK/meta.json")

# 1. Save and verify.
python3 -I scripts/save-oci-layout.py --registry "http://$HOST" --repo hl-ocit --digest "$DIGEST" --ref t --out "$WORK/layout"
python3 -I - "$WORK/layout" "$DIGEST" <<'PY' || fail "layout check"
import hashlib, json, os, sys
root, want = sys.argv[1], sys.argv[2]
assert json.load(open(os.path.join(root, "oci-layout"))) == {"imageLayoutVersion": "1.0.0"}
top = json.load(open(os.path.join(root, "index.json")))
assert [m["digest"] for m in top["manifests"]] == [want], top
assert top["manifests"][0]["annotations"]["org.opencontainers.image.ref.name"] == "t"
blobs = os.path.join(root, "blobs", "sha256")
for name in os.listdir(blobs):
    assert hashlib.sha256(open(os.path.join(blobs, name), "rb").read()).hexdigest() == name, name
idx = json.load(open(os.path.join(blobs, want.split(":")[1])))
plats = sorted(f'{m["platform"]["os"]}/{m["platform"]["architecture"]}' for m in idx["manifests"])
assert plats == ["linux/amd64", "linux/arm64"], plats
for m in idx["manifests"]:
    man = json.load(open(os.path.join(blobs, m["digest"].split(":")[1])))
    for d in [man["config"]] + man["layers"]:
        assert os.path.exists(os.path.join(blobs, d["digest"].split(":")[1])), d
print("layout ok:", len(os.listdir(blobs)), "blobs")
PY

# 2. A corrupted blob in the registry is refused, and no layout is left behind.
LAYER=$(python3 -I - "$WORK/layout" "$DIGEST" <<'PY'
import json, os, sys
b = os.path.join(sys.argv[1], "blobs", "sha256")
idx = json.load(open(os.path.join(b, sys.argv[2].split(":")[1])))
man = json.load(open(os.path.join(b, idx["manifests"][0]["digest"].split(":")[1])))
print(man["layers"][0]["digest"].split(":")[1])
PY
)
# Overwrite the first byte in place (appending would not change what is served: the registry sends only the recorded length).
docker exec "$ID" sh -c "f=/var/lib/registry/docker/registry/v2/blobs/sha256/${LAYER:0:2}/$LAYER/data; printf '\\377' | dd of=\$f bs=1 count=1 conv=notrunc 2>/dev/null"
if python3 -I scripts/save-oci-layout.py --registry "http://$HOST" --repo hl-ocit --digest "$DIGEST" --ref t --out "$WORK/bad" 2>"$WORK/err"; then
  fail "a corrupted blob was accepted"
fi
grep -q "digest mismatch" "$WORK/err" || fail "unexpected error: $(cat "$WORK/err")"
[[ ! -e "$WORK/bad" ]] || fail "a partial layout was left behind"
echo "PASS: save-oci-layout keeps the exact index (digest-verified) and refuses corrupted content"
