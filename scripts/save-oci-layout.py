#!/usr/bin/env python3
"""Save one image index from an OCI distribution registry as an OCI image layout, verified by digest (D-80 (4)).

The portability check proves images in a throwaway registry that it deletes on exit. This keeps the exact proven index: the layout's
index.json names the pushed index digest, and every manifest, config and layer is fetched by digest and refused unless its bytes hash to
that digest. A later step copies the layout to a target registry with digests preserved (for example `skopeo copy --all oci:DIR:REF
docker://...`). Standard library only. The layout is written to a temporary sibling directory and renamed into place only when complete,
so a failed run leaves nothing that looks like a good layout.

Usage: save-oci-layout.py --registry http://HOST:PORT --repo NAME --digest sha256:... --ref TAG --out DIR
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.request

MANIFEST_TYPES = ", ".join([
    "application/vnd.oci.image.index.v1+json",
    "application/vnd.oci.image.manifest.v1+json",
    "application/vnd.docker.distribution.manifest.list.v2+json",
    "application/vnd.docker.distribution.manifest.v2+json",
])
INDEX_TYPES = {"application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json"}
DIGEST_RE = re.compile(r"^sha256:[0-9a-f]{64}$")
CHUNK = 1 << 20


class SaveError(Exception):
    pass


def check_digest(d):
    if not isinstance(d, str) or not DIGEST_RE.match(d):
        raise SaveError(f"unsupported or malformed digest: {d!r}")
    return d


def fetch(url, accept, dest, want):
    """Stream url into dest, hashing as it goes; refuse a body whose sha256 is not `want`."""
    req = urllib.request.Request(url, headers={"Accept": accept} if accept else {})
    h = hashlib.sha256()
    with urllib.request.urlopen(req, timeout=60) as r, open(dest, "wb") as f:
        ctype = r.headers.get("Content-Type", "")
        while True:
            b = r.read(CHUNK)
            if not b:
                break
            h.update(b)
            f.write(b)
    got = "sha256:" + h.hexdigest()
    if got != want:
        os.unlink(dest)
        raise SaveError(f"digest mismatch for {url}: expected {want}, got {got}")
    return ctype


def save(registry, repo, digest, ref, out):
    check_digest(digest)
    if os.path.exists(out):
        raise SaveError(f"output already exists: {out}")
    parent = os.path.dirname(os.path.abspath(out))
    tmp = tempfile.mkdtemp(prefix=".oci-layout-", dir=parent)
    try:
        blobs = os.path.join(tmp, "blobs", "sha256")
        os.makedirs(blobs)
        base = registry.rstrip("/") + "/v2/" + repo

        def blob_path(d):
            return os.path.join(blobs, d.split(":", 1)[1])

        def get_manifest(d):
            check_digest(d)
            p = blob_path(d)
            ctype = fetch(f"{base}/manifests/{d}", MANIFEST_TYPES, p, d)
            with open(p, "rb") as f:
                doc = json.load(f)
            return doc, doc.get("mediaType") or ctype.split(";")[0].strip()

        def get_blob(d):
            check_digest(d)
            if not os.path.exists(blob_path(d)):
                fetch(f"{base}/blobs/{d}", None, blob_path(d), d)

        top, top_type = get_manifest(digest)
        if top_type not in INDEX_TYPES:
            raise SaveError(f"{digest} is not an image index ({top_type})")
        for child in top.get("manifests", []):
            man, _ = get_manifest(child["digest"])
            for d in [man["config"]] + man.get("layers", []):
                get_blob(d["digest"])

        size = os.path.getsize(blob_path(digest))
        with open(os.path.join(tmp, "oci-layout"), "w") as f:
            json.dump({"imageLayoutVersion": "1.0.0"}, f)
        with open(os.path.join(tmp, "index.json"), "w") as f:
            json.dump({
                "schemaVersion": 2,
                "mediaType": "application/vnd.oci.image.index.v1+json",
                "manifests": [{
                    "mediaType": top_type,
                    "digest": digest,
                    "size": size,
                    "annotations": {"org.opencontainers.image.ref.name": ref},
                }],
            }, f)
        os.rename(tmp, out)
    except BaseException:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def main():
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--registry", required=True)
    p.add_argument("--repo", required=True)
    p.add_argument("--digest", required=True)
    p.add_argument("--ref", required=True)
    p.add_argument("--out", required=True)
    a = p.parse_args()
    try:
        save(a.registry, a.repo, a.digest, a.ref, a.out)
    except (SaveError, OSError, ValueError, KeyError) as e:
        print(f"save-oci-layout: {e}", file=sys.stderr)
        return 1
    print(f"saved {a.repo}@{a.digest} as {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
