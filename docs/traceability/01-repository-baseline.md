# 01 — Repository baseline

| Item | Value |
|---|---|
| Target remote | `https://gitlab.com/hospitalia-group/new_pwa.git` (private) |
| Baseline ref / SHA | `qa/pwa-qa-setup` @ `127fd2c33796d6d37effe040dd4372728de01db3` (working tree clean); mission branch `parity/legacy-traceability` |
| Stack | pnpm 10.28 workspace; Node 22.23.5 local (CI image Node 24.20); TypeScript 6.0.3; NestJS 12.6.3 API; Next.js 16.4.6 / React 19.3.1 (patient, provider, admin web apps); Zod 4; PostgreSQL 16 (FORCE RLS, roles `hl_app`, `hl_worker`, `hl_migrator`, `hl_definer`); Vitest 5; Playwright 1.63.0 |
| Backend services | API (`apps/api`), outbox + retention worker (in-process, `hl_worker`), dev OIDC IdP (`infra/dev-idp`, oidc-provider 9.15.1) |
| Migrations | `infra/db/migrations/0001`–`0012` |
| Env | `.env` from `pnpm setup:local` (git-ignored); `INTERNAL_PROXY_SECRET` required in production (R-14) |
| CI | `.gitlab-ci.yml`: `checks`, `full-stack`, `e2e-cross` (Firefox/WebKit) |
| Installed skills | superpowers (official, v7.0.2), project `hospitalia-qa`; Playwright MCP plugin tools |

## Baseline gates (2026-12-01 02:02–02:05 UTC, local, SHA `127fd2c`)
| Command | Exit | Result |
|---|---|---|
| `pnpm lint` | 0 | pass |
| `pnpm typecheck` | 0 | pass |
| `pnpm -r --filter './packages/*' build && pnpm build` | 0 | pass |
| `pnpm test` | 0 | 65 passed |
| `pnpm test:integration` | 0 | 166 passed |
| `pnpm test:e2e` | 0 | 44 passed (chromium 28, pwa-chromium 4, mobile 6+6) |
| GitLab pipeline 3135503858 (`127fd2c`) | success | checks ✓, full-stack ✓, e2e-cross ✓ (Firefox 28/28, WebKit 28/28) |

No baseline failures. Earlier failures and fixes are recorded in `docs/test-evidence/*` and `docs/qa/defect-register.md`.
