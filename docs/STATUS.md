# STATUS

Updated: 2026-12-02 · Working branch **`feat/frontend-shells`** on `hospitalia-group/new_pwa` (GitLab). Nothing merged to `main`;
nothing deployed. Pushes only on Mohamed's request (D-49: direct `git push` works again; no force-push, merge or deploy).

Read at every session start: this file, `docs/decisions/2026-12-02-decision-log.md` (D-01…D-49, with a status table), the ADRs in
`docs/adr/` (0001–0012) and `docs/decisions/adr-0013…0020` (architecture revision), and the evidence file
`docs/test-evidence/2026-12-01-frontend-shells.md` (per-pipeline CI results, file-level, Firefox/WebKit separate).

## Current state (2026-12-02)
| Area | State |
|---|---|
| Prioritised slices 1–4 | D-46 supervisor nav, D-47 PWA updates gated on release acceptance, batch 3 (W-15/W-4/W-5), D-48 `auth_time` step-up — all **green in CI on all engines** (pipelines 3142930956, 3143015785, 3143159330) |
| Architecture revision | Batches 1–3 applied (ADR-0013…0020 "Applied" sections). Group 1 safe fixes (E-14 log hygiene, W-13 language switch, W-6 admin labels, W-8 wording, D-12 table ownership, ADR-0006/0008 amendments) applied locally 2026-12-02 |
| Held for Mohamed | ADR-0013 §4 session limits; ADR-0014 §5–9 topology/trust; ADR-0015 shared rate limiting (run one API task until decided); ADR-0016 §7–8; ADR-0017 §2–5, §7–8; ADR-0018 §5–6; ADR-0020 §4 |
| Blocked / external | R-25 counsel review (EG/SA) and clinical-owner sign-off; AWS region and data residency (D-12); staging checks of ALB settings (D-14); F07 video (ADR-0005); production IdP choice (D-48 remainder: refuse missing `auth_time`, MFA `acr`/`amr`, back-channel logout) |
| Push route | Direct git push restored (D-49); GitLab API mirror no longer needed |

## History (before 2026-12-02)
Phase 4 gap closure was delivered on `phase-4-gap-closure` and Phase 3a/3b in MR !3 (2026-11-30). The sections below are kept as written then.

## Phase 4 — delivered (stacked on MR !3)
| Item | State |
|---|---|
| R-14 | BFF→API HMAC signature required in production |
| F01 | Config drafts, contrast-gated publish, rollback (0008); domain claim/DNS TXT verify/revoke (0009) |
| Onboarding | Clinician profile for provider-role members, login link, credentials (R-19 closed) |
| F09 | Notification preferences (0010); external channels still suppressed (no vendor) |
| F10 | Own-data export, erasure request tracking, retention job (0011) |
| R-08 | Per-tenant audit hash chain + `pnpm audit:verify` (0012); chain-head anchoring open |
| Gates | lint/typecheck exit 0, unit 65, integration 134, E2E 31 locally. Earlier Phase 4 CI runs failed on a typecheck error, fixed (see evidence) |

## Owner decisions 2026-11-30
Plan approved. D1 treating clinician only, void with reason. D2 explicit release, also per addendum. D3 multi-country pilot in Saudi
Arabia and Egypt (one deployment per country proposed, ADR-0015 pending counsel). D4 clinical owner, devices and screen-reader
testers available. D5 merge `fix-and-structure` first (done). D6 legacy repo `hospitalia/website` (parity matrix `docs/legacy-parity.md`).

## Phase 3a/3b — delivered on the feature branch
| Item | State |
|---|---|
| F06 encounters | Migration 0007 (FORCE RLS, guard triggers, no DELETE), API draft/sign/release/addenda/addendum-release/void, provider editor, patient visit summary |
| PWA (ADR-0010) | Tenant manifest and icons, static-only service worker, generic offline page, update prompt, sign-out cache clearing, back/forward privacy handler, CSP `worker-src`/`manifest-src` |
| 3b-11 | Idempotent retry and read-back for hold, confirm, reschedule and cancel; "Checking your booking…" state |
| Gates | lint, typecheck, unit 60, integration 101, E2E 26: all pass locally. CI green except `c316047` (fixed in `c81a354`) |

## Open before Phase 3 release
Real-device matrix (3b-2/4/5/10/11 on Android Chrome, iPhone Safari, iPhone Home Screen); manual WCAG audit with screen readers
(AR/EN); clinical owner sign-off on D1/D2 (R-25); 3b-6 two-build update test; 3b-8 lab performance; Arabic copy review (R-12).
F07 video remains **blocked** (ADR-0005). GitLab account verification for `dr.mohessam` (main pipelines show 0 jobs).

## Structure and hardening (2026-11-30, merged to `main` as MR !2)
| Item | State |
|---|---|
| API restructure | 13 bounded-domain modules under `apps/api/src/domains/`, public `index.ts` per domain, ESLint boundary rule (ADR-0008) |
| Web deduplication | Shared shell, CSP proxy, config, theme and formatters; 12 identical files per app removed |
| R-13 | Fixed: nonce-based script CSP, no `'unsafe-inline'` for scripts |
| R-20 | Fixed: separate `hl_worker` DB role (migration 0006) |
| Docs | Added architecture, onboarding, runbooks (backup/restore, release/rollback, incident), UAT checklist, compliance responsibility matrix |

Note: `.env.example` could not be updated (blocked by the project's `.env.*` deny rule); `WORKER_DATABASE_URL` is documented in README and onboarding.

## Phase 2 — delivered
| Area | State |
|---|---|
| Schema | Migrations 0002–0005: surfaces, catalog, providers/credentials, availability, bookings (exclusion constraints, immutable snapshot, column grants), status events, consent ledger, idempotency, outbox, notifications |
| F02 consent | Versioned append-only ledger; required vs optional marketing; booking and confirmation gated |
| F03 catalog | Bilingual, filters, disabled modalities hidden server-side, only approved + verified clinicians |
| F04 booking | Slots generated in PostgreSQL (tenant TZ); hold (10 min) → confirm; cancel (policy window); reschedule; idempotency; one hold per patient |
| F05 dashboard | Upcoming/past, statuses, generic in-app updates |
| F06 (read) | Provider schedule, check-in/no-show on provider host |
| F08 | Admin console on admin host: metrics, services, credential verification, availability API, bookings, scheduler role grants |
| F09 | Transactional outbox, SKIP LOCKED worker, retry/backoff/dead-letter, reminders; email/SMS suppressed (no approved vendor) |
| OpenAPI | `docs/openapi.json` generated from Zod contracts; drift test |
| Security review | Independent review done; 1 high + 4 medium fixed with regression tests; 1 low open (R-20); R-21 accepted by owner |

Gates (2026-11-28 02:01–02:02 UTC): lint ✓, typecheck ✓, unit 30/30, integration 74/74, build ✓, E2E 21/21, audit ✓. CI not executed.

## Blocked
- **F07 telemedicine** — Stream hosts denied by network policy; no sandbox credentials (ADR-0005). Needed: network allowance, sandbox key/secret via environment secret store, owner approval of call-type settings. Phase 3 depends on this.
- Official documentation sites unreachable (V-01).

## Owner decisions (2026-11-28, ADR-0007)
- Admins may see patient names with service names (R-21 accepted).
- One unconfirmed hold per patient; single reminder 10 minutes before the appointment.
- Hold TTL 10 min and check-in window 2 h unchanged.

## Repository
- Remote: https://gitlab.com/hospitalia-group/new_pwa (private). `main` = MR !1 + MR !2 merged; work branch `feature/encounters-pwa-parity`.
- CI: `.gitlab-ci.yml` (validated by GitLab CI lint); runs on every push and merge request.

## Deferred (recorded)
F01 branding publish/preview/rollback UI and DNS/TLS domain verification; provider onboarding UI; notification preferences;
home services; payments; scheduler booking on behalf of patients; receipts/documents.

## Next actions
- Owner review of `feature/encounters-pwa-parity` and a merge request when approved (not opened).
- Run the real-device matrix and manual accessibility audit (Phase 3b gates), then Phase 4 items per the approved plan.
- Phase 3c video only after the Stream prerequisites (network, sandbox credentials, DPA/counsel).

## Local run
```
pnpm install && pnpm setup:local && pnpm build
pnpm test && pnpm test:integration && pnpm test:e2e
```
Hosts: patient http://hospitalia.localhost:3000 · provider http://provider.hospitalia.localhost:3001 · admin http://admin.hospitalia.localhost:3002
(Saudi demo: `saudi-demo.localhost` equivalents). Dev IdP logins (any password): `syn-patient-a`, `syn-provider-a`, `syn-admin-a`.
