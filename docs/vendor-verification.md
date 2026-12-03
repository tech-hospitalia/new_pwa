# Vendor and dependency verification log

Reference date: 2026-11-28. Environment: Claude Code cloud container (Linux, 4 vCPU, 15 GiB).

## Verification method and limitation

The session network policy **denies** the official documentation hosts (proxy `403 no rule allows this host`):
getstream.io, nextjs.org, docs.nestjs.com, postgresql.org, pnpm.io, playwright.dev, asvs.owasp.org, w3.org, openid.net.
Reachable: registry.npmjs.org, nodejs.org (`dist/index.json`), code.claude.com.

Consequently, versions below were verified **only** from npm registry manifests (`npm view <pkg> version peerDependencies engines`)
and installed package contents. API usage is checked against the installed package's type definitions and bundled docs.
**Official documentation review is outstanding** for every row (action V-01 in `risks.md`). Nothing here is a claim that a
vendor's current documentation was read.

## Runtime and services (observed)

| Item | Observed | Source / command | Decision |
|---|---|---|---|
| Node.js | v22.23.5 installed | `node -v` | Use; Node 22 is an LTS line. nodejs.org index lists v26 (Lithium) and v24 (Krypton) as newer LTS lines. Upgrade to 24/26 tracked as R-09. |
| pnpm | 10.28.0 | `pnpm -v` | Pinned via `packageManager`. |
| PostgreSQL | 16.15 (Ubuntu package) | `select version()` | Real local cluster for dev/integration tests. |
| Docker | CLI 29.9.3; **daemon not running** | `docker info` | Docker Compose file provided for developer machines; not executed here. |
| Chromium/Playwright | playwright 1.63.0, chromium-1243 preinstalled | `require('playwright/package.json')` | Pin `@playwright/test` 1.63.0 to match browsers. |

## npm packages (registry-verified 2026-11-28)

| Package | Pinned | Peer / engine evidence | Notes |
|---|---|---|---|
| typescript | 6.0.3 | typescript-eslint 8.74.0 peer `>=4.8.4 <6.1.0` | TS 7.0.2 exists but is excluded by the lint peer range. |
| next | 16.4.6 | peer react `^19`, node `>=20.9.0` | |
| react / react-dom | 19.3.1 | | |
| @nestjs/core, common, platform-express, testing | 12.6.3 | peers rxjs ^7.1, reflect-metadata ^0.2, node >=20 | |
| rxjs / reflect-metadata | 7.8.2 / 0.2.2 | | |
| pg / @types/pg | 8.23.1 | | Parameterized queries only. |
| zod | 4.6.7 | | Runtime validation. |
| intl-messageformat | 12.2.1 | | ICU message formatting (ADR-0004). |
| tailwindcss / @tailwindcss/postcss | 4.3.5 | | |
| vitest | 5.1.2 | node `^22.12 || ^24 || >=26`, @types/node `^22 || >=24` | |
| @playwright/test | 1.63.0 | next peer `^1.51.1` | |
| eslint / @eslint/js / typescript-eslint | 10.16.0 / 10.0.1 / 8.74.0 | eslint node `^22.13` | |
| oidc-provider | 9.15.1 | deps koa ^3, jose ^6 | **Dev/test IdP only**, never production. |
| openid-client | 6.9.1 | | Relying party in API. |
| helmet / cookie-parser | 8.3.0 / 1.4.7 | | |
| @stream-io/video-react-sdk | 1.46.4 (registry) | peer react `^17||^18||^19` | **Not installed.** Telemedicine BLOCKED (see below). |
| @stream-io/node-sdk | 0.9.8 (registry) | node `>=22.12.0` | **Not installed.** |

Exact resolved versions are recorded in `pnpm-lock.yaml`. Security advisories: `pnpm audit` results are stored in
`docs/test-evidence/` per run.

## GetStream Video — status: BLOCKED

- getstream.io and `*.stream-io-api.com` are denied by the session network policy; no Stream sandbox app, API key or secret has been provided.
- Per CLAUDE.md §2/§8: telemedicine is disabled server-side (`telemedicine` feature flag forced off; endpoints return `503 FEATURE_DISABLED`),
  no simulated tokens or calls exist, and AT04–AT10/AT14 live evidence is **blocked**.
- Unblock inputs required: (1) network allowance for Stream API/docs hosts, (2) sandbox app key/secret via the environment secret store,
  (3) owner approval of call-type `telemedicine_private` settings after dashboard review.

## AWS regions for the Middle East — verified from AWS directly (2026-12-02, D-67)
- Source: AWS documentation, "AWS Regions" list — `https://docs.aws.amazon.com/global-infrastructure/latest/regions/aws-regions.html`,
  fetched 2026-12-02 ~20:20 UTC (page SHA-256 prefix `8e14c5d7be20314f`).
- Listed: **`me-south-1` Middle East (Bahrain), 3 Availability Zones, opt-in required**; **`me-central-1` Middle East (UAE), 3 AZs, opt-in
  required**.
- **Not listed: `me-central-2` or any Saudi Arabia / Riyadh region.** On AWS's own list the Saudi region is not available as of this date;
  no plan may depend on it (D-64). Re-check this page before any production-region decision; per-service parity (ECS Fargate, ElastiCache
  for Valkey, RDS) is to be checked on AWS's regional services list for whichever region is proposed.
- In-Kingdom option today (founder note, 2026-12-02 22:12 Cairo): **Huawei Cloud (Riyadh)**. A Huawei Cloud deployment path needs its own
  evaluation and is **not in scope now**.
