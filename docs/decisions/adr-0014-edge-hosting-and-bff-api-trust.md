# ADR-0014 — Edge, hosting and BFF→API trust on AWS

Status: **proposed** (engineering, 2026-12-02, architecture revision) · Related: ADR-0006, D-02, D-13…D-17, R-14, R-27 ·
Findings: E-2, E-3, E-5, E-6, E-7, E-9, E-11, E-12, E-13, E-14

## Context
D-16 chose CloudFront → ALB → web apps (BFF) → API with `TRUSTED_INGRESS_HOPS=2`. The review found that the API could not run as a
separate service at all (it bound to loopback), that the BFF→API hop is unencrypted and the BFF has no start-up validation, that the
forwarded proto was taken from the request on one path, and that the edge conditions D-13/D-14 rely on exist only as prose.

## Decision
Applied in batch 1 (safe: no change to boundaries, trust model or topology):
1. **API bind address is configuration (E-2).** `API_HOST`, loopback by default; production must set it explicitly (start-up fails
   otherwise). Access is then limited by network rules, not by the bind address.
2. **One source for the forwarded proto (E-6).** `forwardedProto()` in `@hl/web-bff`, never from the incoming request: an explicit
   `PUBLIC_PROTO` (`https`/`http`) wins; without it, production means `https` (fail safe). The proxy path previously used Next's value,
   which is `http` when CloudFront→ALB is plain HTTP — every browser API call would then have been refused by the API's https check while
   pages kept working. **Deployment setting:** `PUBLIC_PROTO=https` in production; local and CI set `PUBLIC_PROTO=http`. (The first version
   inferred the scheme from `NODE_ENV`; `next start` always runs as production, so local sign-in broke with `invalid_redirect_uri` — caught by
   the local E2E gate before anything was pushed.)
3. **HSTS in production (E-11).** `Strict-Transport-Security: max-age=31536000` on BFF pages; no `includeSubDomains`/`preload`, so a
   tenant's own domain does not bind the hospital's other hosts.
4. **Proxy limits (E-12).** Bodies over 64 KB (the API limit) get 413 before anything is forwarded; the upstream call has a 15 s timeout; a
   timeout is 504 and an unreachable API 502, both `no-store` (the client already treats them as "outcome uncertain, re-read").

Held for Mohamed (structural: topology or trust model):
5. **API placement (E-2).** Either a separate ECS service behind an internal ALB (scales independently; needs E-6/E-9 hardening and
   internal TLS) or a sidecar in each web task (loopback stays correct, `TRUSTED_PROXY_IPS=127.0.0.1`; API scales with the web tier).
   Recommendation: separate service, because the outbox worker and rate limiting (ADR-0015) want independent scaling.
6. **Encrypt the BFF→API hop and validate BFF config at start-up (E-3) — decided D-51 (ECS Service Connect TLS); start-up check applied
   2026-12-02:** each web app's `instrumentation.ts` calls `assertBffConfig` and exits with code 1 when, in production, the API URL is not
   https (plain http only to a loopback address), the signing secret is under 32 characters, the key id or the proxy count is missing.
   Original text: TLS via internal ALB/ACM or ECS Service Connect; a BFF
   `instrumentation.ts` check requiring an `https://` `API_INTERNAL_URL`, a ≥32-character `INTERNAL_PROXY_SECRET` and
   `TRUSTED_INGRESS_HOPS` in production. The validation part is safe and can ship with batch 2 once placement (5) is decided, since it fixes
   the URL scheme.
7. **Edge as code (E-7) — written 2026-12-02 (D-51), validated only, never applied.** `infra/terraform/aws/modules/edge/` (AWS provider pinned
   6.74.0, Terraform ≥ 1.17): ALB ingress from the CloudFront origin-facing prefix list only, listener default 403, every forwarding rule
   requires the `X-Origin-Verify` header (value from Secrets Manager), XFF `append` without client port, invalid headers dropped, idle 60 s,
   `/healthz` target checks; one CloudFront distribution per tenant with its verified domains and us-east-1 certificate, viewer Host forwarded,
   pages CachingDisabled, only `/_next/static/*` cached, HTTPS-only to the origin. `terraform test` (mock provider, plan only) checks these
   settings; CI job `terraform-edge` runs fmt/validate/test when `infra/terraform` changes. Not in this module yet: ECS services, Service
   Connect TLS (item 6), WAF, DNS records. Original text: Terraform/CDK for CloudFront and the ALB: origin request policy forwarding the viewer Host; CachingDisabled for
   everything but `/_next/static/*`; ALB restricted to CloudFront **plus** a secret origin header checked by a listener rule (the managed
   prefix list alone admits any CloudFront distribution); ALB `xff_header_processing.mode=append`, `xff_client_port.enabled=false`; an
   alternate domain name and ACM certificate per verified tenant domain (F01 activation does not cover this today); a staging smoke test of
   the header chain.
8. **HMAC v2 (E-6, E-9) — applied 2026-12-02 (D-51).** `v2.<kid>.<ts>.<hex>` over version, key id, time, method, proto, host, path,
   the body's SHA-256 as the API received it (Nest `rawBody`) and the client IP; `INTERNAL_PROXY_KEYS` holds `kid=surface:secret` entries
   (current and previous for rotation); a key of one surface is refused on another surface's host; v1 only until `INTERNAL_AUTH_V1_UNTIL`
   (required in production if the v1 secret is still set). The whole E2E suite runs on v2 with v1 refused. Original text: Version the canonical string and add proto and a body SHA-256; key ids with current and previous secrets for
   rotation; per-surface secrets so the patient BFF cannot claim the admin host.
9. **Unresolved client IP (E-5) — applied 2026-12-02 (D-51):** through the BFF without a resolvable client address, the request is
   throttled in a separate `unresolved` group (never the BFF's own address) and `client_ip_unresolved` is logged (sampled) for alarms;
   it is not refused. Original text: In production, log `client_ip_unresolved` and use a separate, alarmed bucket (or refuse with 503) rather
   than silently falling back to the BFF's own address — one ALB setting mistake would otherwise lock a whole tenant out of sign-in.
10. **Load-balancer operation (E-13) — applied in batch 2** (independent of placement (5), so not held with (6)):
    - Each web app serves `GET /healthz` → `200 {"status":"ok"}`, `no-store`, for any Host (ALB health checks send the target's IP);
      it does not call the API, so an API outage does not take every web target out of rotation. Every other page on an IP host is
      still 404.
    - API: `GET /api/v1/health/live` (process only, never the database: a database outage must not restart healthy tasks) and
      `GET /api/v1/health/ready` (database; 503 `{"status":"unavailable"}` without detail, and 503 from the start of shutdown so the ALB
      drains the target while in-flight requests finish). `/api/v1/health` is unchanged (local stack and CI wait on it). Only these
      three routes skip tenant resolution.
    - Idle connections outlive the ALB's 60 s idle timeout: API `keepAliveTimeout` 65 s and `headersTimeout` 66 s; the web apps'
      `start` scripts pass `--keepAliveTimeout 65000` (Next's default is 5 s, which makes the ALB reuse closed sockets → 502).
    - The outbox and retention loops stop on the first SIGTERM/SIGINT, so no new batch starts while the process drains.
    - Deployment settings this implies (recorded, not applied — no infrastructure exists yet): target-group health path `/healthz`
      (web) and `/api/v1/health/ready` (API); ALB idle timeout ≤ 60 s; ECS stop timeout ≥ the deregistration delay.
11. **Log hygiene (E-14) — applied 2026-12-02 (group 1).** Log the error name and PostgreSQL code, not free-text messages that can contain
    input values. The logger no longer accepts a `message` field; `errorFields(e)` gives `{ name, code }` (a short identifier code only);
    the five call sites use it. `apps/api/src/http/log.test.ts` (seen failing first) also scans the API for any `log(…, { message })`.

## Portability (D-68, founder 2026-12-02 22:14 Cairo)
- Every service — API, BFF/web apps (patient, provider, admin) — ships as a **container image**, so it runs on any container platform: ECS
  Fargate now, Huawei Cloud CCE/CCI later. (Dockerfiles: planned slice; there are none yet.)
- **ECS Service Connect** (D-51 (6)) is the AWS way to give the BFF→API link TLS; the application only sees an `https://` `API_INTERNAL_URL`,
  so on another platform the same link is provided by its service mesh or an internal load balancer — no code change.
- CloudFront/ALB are AWS module code under `infra/terraform/aws/`; a Huawei deployment would use its own CDN and ELB module set with the same
  rules (origin locked to the CDN, forwarded-for appended, `/healthz` checks).

## Alternatives considered
- Keep loopback and require the sidecar layout: simpler trust, but couples API scaling to the web tier and doubles DB pools.
- Terminate TLS only at the ALB and rely on the VPC: rejected by CLAUDE.md §9 for traffic carrying session cookies and PHI.

## Evidence
`tests/integration/health.test.ts` and `tests/e2e/health.spec.ts` (E-13: tenant-less live/ready and `/healthz`, other routes still
tenant-bound, keep-alive above 60 s), `apps/api/src/domains/platform/health.controller.test.ts` (503 on database failure and from shutdown
start; live stays up), `apps/api/src/lifecycle.test.ts` (loops stop once), `packages/web-bff/src/lb-readiness.test.ts` (start scripts and
routes) — all seen failing first. `apps/api/src/config/env.test.ts` (API_HOST), `packages/web-bff/src/proxy.test.ts` (proto, 413, 504/502),
`packages/web-bff/src/security.test.ts` (HSTS).
