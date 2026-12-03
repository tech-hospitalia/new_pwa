# Container portability evidence — 2026-12-02 (R18, D-71, D-74)

- **Command:** `BUILD_CA_FILE=<proxy CA> bash scripts/container-portability-check.sh` (all four images), cloud session container,
  Docker 29.9.3 (containerd image store), buildx 0.39.0, arm64 by QEMU user emulation (`tonistiigi/binfmt@sha256:8f58e621…`).
- **Exit code 3** = Docker checks passed, Kubernetes and Fargate BLOCKED (never counted as passed). Raw output: `portability-check.txt`.
- **Passed:** each image built once as a multi-arch index (linux/amd64 + linux/arm64) and pushed to a plain OCI registry
  (`registry:3.0.0`, no cloud registry API); the same digest pulled and run per architecture — correct `uname -m`, non-root, API fails
  closed without configuration, web apps answer `/healthz` with a safe configuration; no proxy settings or secret mounts in image config
  or history; the private build CA is in no file; no `.env` files; no AWS/GCP/Azure/Huawei SDK in `node_modules`.
- **BLOCKED — Kubernetes (k3s v1.36.7):** k3s starts (with `--kubelet-arg=fail-cgroupv1=false`, cgroup v1 host), but every pod sandbox
  fails: `runc init: failed to update /proc/self/oom_score_adj: Permission denied`. This host forbids lowering `oom_score_adj` even for
  root, so kubelet cannot start pods here. The script probes this and reports BLOCKED. Needs a CI runner or developer machine.
- **BLOCKED — ECS Fargate:** needs an AWS account and approval (D-12).
- Digests are of this run's build context (they change with any source change); they prove "one index, no rebuild" within the run.
- Earlier single-image (API) runs during development exposed and fixed: a SIGPIPE exit under `pipefail` (`| head`), and a false positive
  where the CA probe matched a public root that Node embeds (the probe now uses only certificates Node does not ship).
