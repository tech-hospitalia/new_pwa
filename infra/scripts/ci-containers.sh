#!/bin/sh
# CI `containers` job (R18; advisor approval 2026-12-03, D-75): runs only when container inputs change.
# Runs in docker:29.9.3 against a docker:29.9.3-dind service. Builds every image, checks it (scripts/container-check.sh), then builds
# each as one amd64+arm64 index, pushes it to a throwaway plain OCI registry and runs the same digest per architecture
# (scripts/container-portability-check.sh). Kubernetes is deferred to staging (K8S=0); Fargate is a separate runbook step (docs/runbooks/fargate-proof.md; AWS access per D-81).
# Prints the job's own wall-clock minutes so the CI minute cost is visible on every run.
set -eu
started=$(date +%s)

# Container inputs. In merge-request pipelines GitLab's rules:changes compares the whole MR with its target branch, so the job would run
# on every push while the MR touches any of these. A content fingerprint, cached only after a passing run, stops it early instead.
# Keep this list identical to the job's rules:changes in .gitlab-ci.yml.
INPUTS="infra/docker .dockerignore package.json apps/*/package.json packages/*/package.json pnpm-lock.yaml pnpm-workspace.yaml
packages/web-bff/src/next-config.ts scripts/container-check.sh scripts/container-portability-check.sh infra/scripts/ci-containers.sh"
# shellcheck disable=SC2086 # word splitting and globbing of INPUTS are intended
fingerprint=$(find $INPUTS -type f 2>/dev/null | LC_ALL=C sort | xargs sha256sum | sha256sum | cut -d' ' -f1)
mkdir -p .containers-verified
if [ "$(cat .containers-verified/fingerprint 2>/dev/null || true)" = "$fingerprint" ]; then
  echo "containers: SKIPPED — container inputs unchanged since the last passing run (fingerprint $fingerprint); nothing new to verify."
  exit 0
fi
echo "containers: inputs fingerprint $fingerprint (no passing run recorded for it) — running the full check"

apk add --no-cache bash python3 nodejs curl coreutils >/dev/null
# arm64 emulation for the multi-arch build (registers QEMU in the dind kernel; pinned by digest).
docker run --rm --privileged tonistiigi/binfmt@sha256:8f58e6214f4cc9dc83ce8f5acad1ece508eb6b20e696a8c1e9f274481982c541 --install arm64 >/dev/null
# The daemon is another host: published ports are reached at HOST_ADDR and must bind on all of its interfaces.
export HOST_ADDR="${HOST_ADDR:-docker}" PUBLISH_ADDR=0.0.0.0 K8S=0
bash scripts/container-check.sh
t1=$(date +%s)
bash scripts/container-portability-check.sh
t2=$(date +%s)
echo "$fingerprint" > .containers-verified/fingerprint
echo "containers job timing: container-check $(( (t1 - started) / 60 )) min, portability $(( (t2 - t1) / 60 )) min, total $(( (t2 - started) / 60 )) min"
