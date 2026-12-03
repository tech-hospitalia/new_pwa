# Mission execution state — legacy traceability, parity and full QA

> Re-read this file, `CLAUDE.md`, `docs/legacy-parity.md`, `docs/qa/*` and `.claude/skills/hospitalia-qa/SKILL.md` before continuing
> after a context reset. Do not restart completed investigations.

**Mission brief:** owner message 2026-12-01 ("HOSPITALIA LEGACY TRACEABILITY, FUNCTIONAL PARITY & FULL QA EXECUTION").
**Branch:** `parity/legacy-traceability` (local), created from `qa/pwa-qa-setup` @ `127fd2c33796d6d37effe040dd4372728de01db3`.
Stack: `main` `9849bcf` ← MR !3 `feature/encounters-pwa-parity` `e3c8230` ← `phase-4-gap-closure` `c00dc9e` ← `qa/pwa-qa-setup` `127fd2c` ← this branch.

## Repositories (pinned)
| Repo | Ref | SHA | Notes |
|---|---|---|---|
| Target `gitlab.com/hospitalia-group/new_pwa` | `qa/pwa-qa-setup` | `127fd2c33796d6d37effe040dd4372728de01db3` | base of this mission |
| Legacy `gitlab.com/hospitalia/website` (id 24497251) | `master` (default) | `2794e85e4e1fc850da422485b89bc710dad338b0` | 2021-07-31; no release tags exist |
| Legacy | `dev` | `9a8278d5db0c044086aa5356c497b6d9fa0e8df6` | 2022-03-23; newest code (installments) |
| `hospitalia-tech/website` (named in brief) | — | — | **404 Project Not Found** (re-verified 2026-12-01); owner confirmed `hospitalia/website` on 2026-11-30 |

Legacy access: read-only via the GitLab API; 107 (master) / 124 (dev) JS sources copied to the session scratchpad (outside the repo,
not executed). `.env*`, `amplify.yml` and lockfile not read. Legacy backend repository and other legacy projects (provider app,
admin panel) are **not authorized** → backend behaviour is unverifiable from source (BLOCKED for server-side parity).
Production `https://app.hospitalia.net` is not accessed (production system).

## Capabilities actually available (2026-12-01)
| Capability | Status |
|---|---|
| Superpowers (writing-plans, TDD, systematic-debugging, verification-before-completion, brainstorming, dispatching via Agent tool) | available, used |
| Subagents (Agent tool, Explore type) | used for 4 parallel read-only investigations |
| Playwright Test 1.63.0 (Chromium installed; Firefox/WebKit in CI image) | used |
| Playwright MCP (plugin tools) | available |
| Playwright planner/generator/healer agents | **not configured** (`playwright init-agents` not run; would not be loadable in this session) |
| Hospitalia QA skill (`.claude/skills/hospitalia-qa`) | available |
| Official vendor docs (getstream.io, playwright.dev) | **BLOCKED** — egress proxy 403 |
| GetStream sandbox / credentials | **BLOCKED** — none provided (not requested) |
| GitLab API (existing authorized token) | available |

## Work packages
| # | Package | Status |
|---|---|---|
| WP0 | Environment + repository discovery, baseline | done — `01-repository-baseline.md` |
| WP1 | Legacy reverse engineering | done — `02-legacy-feature-inventory.md`, `03-target-feature-inventory.md` |
| WP2 | Traceability matrix (CSV) | done — `04-…csv` (54 rows; generator kept in session scratchpad `qa/rtm.py`) |
| WP3 | Business-logic comparison, gap register | done — `05`, `10` |
| WP4 | Integration register incl. GetStream audit | done — `06` (Stream BLOCKED, fail closed PASS) |
| WP5 | White-label + tenant isolation | done — `07`, `08`, `09` (R-27 FAIL, owner decision) |
| WP6 | TDD remediation of verified gaps | done for GAP-01..05, DEF-I18N-01, NEW-DEF-BOOK-01 (`4e5d94f`, `79b3bf2`); other gaps need owner decisions (`10`) |
| WP7 | Full QA run, metrics, release readiness | done locally — `12`, `13`, `14`, `15` (NO-GO); Firefox/WebKit not re-run at `79b3bf2` |

## Commits on this branch
- `4e5d94f` Close verified parity gaps: working hours UI, profile edit, mark read
- `79b3bf2` Address parity review findings; fix booking deadlock returning 500
- (next) traceability documents 05–15 and register updates

## Last verified run
`79b3bf2`, 2026-12-01 02:35–02:38 UTC: lint/typecheck/build 0; unit 69; integration 173; E2E 50 — all passed.

## Open
- R-27 / QA-01 / QA-02 (owner authorization to fix).
- Owner decisions listed in `10-prioritized-gap-register.md`.
- Branch not pushed: pushing would run CI `e2e-cross` (Firefox/WebKit) for evidence — awaiting owner approval.

## Next executable action
Await owner: push approval for CI cross-engine evidence; decisions on R-27 and P1 gaps.
