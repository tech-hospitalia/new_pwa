# Frontend shells — first slice evidence (2026-12-01)

Branch `feat/frontend-shells` (local) from `7c9482e`. Plan: `docs/superpowers/plans/2026-12-01-frontend-shells.md`.
Synthetic tenants/users only. Telemedicine off; no teleconsultation, SDK or credit code on this branch.

## Gates (run `fs1`, 2026-12-01 18:58–19:01 UTC; Chromium only locally)
| Command | Exit | Result |
|---|---|---|
| `pnpm lint` / `pnpm typecheck` / `pnpm -r --filter './packages/*' build && pnpm build` | 0 / 0 / 0 | pass |
| `pnpm test` | 0 | 85 passed (16 files) |
| `pnpm test:integration` | 1 | 172 passed, 1 failed (QA-08, pre-existing intermittent); immediate re-run 173/173 |
| `pnpm test:e2e` (chromium, pwa-chromium, mobile-chromium, mobile-iphone-viewport) | 0 | 54 passed |
| Firefox / WebKit | — | NOT RUN (no push/CI in this slice) |
| Physical devices, screen readers | — | NOT RUN |

New spec `tests/e2e/frontend-shells.spec.ts` (red first: 3/3 failed before the shells existed, then 3/3 pass).
Rendered evidence (synthetic): `patient-services-360-ar.png`, `admin-bookings-1280-ar.png` in the session scratchpad (not committed).

## Visual fidelity
| Item | Status |
|---|---|
| Admin canvas `#F8F9FC`, 256 px sidebar, 24 px / 600 titles, grouped sidebar, rounded table surface | **verified by test** against the stated reference values |
| Admin sidebar violet `#2b1a63`, borders/muted text, Inter/Cairo rendering | **provisional** (reference hex not supplied; fonts named, not bundled — system fallback renders) |
| Admin buttons use the tenant brand token (teal for tenant A) | provisional — needs an admin palette decision |
| Patient bottom tabs, header current-page state | structural first pass; tenant tokens only; **not** matched to reference sheets (assets not available locally) |

## Gaps (documented, not faked)
- Branch/clinic model: no branch entity in the schema (services carry free-text location only) → branch-scoped catalog and
  clinic selection need schema + authorization design (who may see/edit which branch).
- Global admin search: no search API → no search box; booking queue offers the existing server status filter only.
- Admin dark theme: shared `@hl/ui` surfaces hard-code light colours; a toggle would produce unreadable cards → deferred
  until a token audit of shared components.
- Booking queue text search, sorting and date range: not supported by the API.
- Patient sign-in/onboarding, clinic selection, clinician detail, notifications and settings visuals: next phase with assets.

## Slice 1b — reference alignment (`Hospitalia-PWA-UI-Instructions.md`, run `fs2`, 20:19–20:22 UTC)
Gates: lint/typecheck/build 0; unit 85; integration 173/173; E2E 55 (chromium, pwa-chromium, mobile-chromium,
mobile-iphone-viewport). Firefox/WebKit, devices and screen readers NOT RUN. New assertions were red first (3 failed).
Rendered evidence (synthetic, scratchpad only): patient services 390 px AR/EN, booking 390 px AR, admin bookings 1440 px AR/EN.

| Reference item | Status |
|---|---|
| Admin sidebar `#2F195E`, selected row `#452F6E`, icon + text, table header `#F2F4F8`, title + subtitle | implemented; colours verified by test (header tint visible only when rows exist) |
| Admin teal selected accent | implemented with provisional `#2DD4BF` (hex not supplied) |
| Patient floating rounded bar, white selected capsule with icon + label, safe-area padding | implemented in the **tenant** primary colour (tenant A seed is teal per CLAUDE.md; plum `#8A0F8E` appears when a tenant publishes it) |
| Patient soft tint / canvas / input tokens | `--brand-soft` derived from the tenant primary; `--patient-canvas`, `--patient-input` defined |
| Stacked service cards with icon tile and mirrored direction arrow | implemented; existing links and labels kept |
| Horizontal day strip, rounded slot pills | implemented; fixed a page-overflow bug (visually hidden radios escaped the scroll container) |
| Slot selection → bottom bar with fee and "continue" | NOT done: today a slot tap holds immediately (server-authoritative); a two-step flow changes tested behaviour — next slice |
| Sign-in/registration/OTP, branch picker, clinician detail, appointments tabs, notifications, health/profile settings | NOT done (separate slices; branch entity and several APIs absent) |
| Logos | none rendered: no approved artwork in the repository (`logoAssetKey: null`) |
| Known visual issue | "My appointments" wraps in the 390 px tab bar — shorter tab label needs a copy decision |

## Slice 1c — patient screens mimic the mobile reference sheets (run `fs3`, 23:52–23:55 UTC)
Gates: lint/typecheck/build 0; unit 85; integration 173/173; E2E 56 (Chromium projects). Firefox/WebKit, devices NOT RUN.
New assertions red first (2 tests failed), then green. Screenshots (synthetic, scratchpad only): home 390 AR/EN, appointments
390 AR, history 390 EN, booking 390 EN / 360 AR.

| Reference screen | Implemented on real routes | Left out (no backing data/route) |
|---|---|---|
| Bottom bar | Floating pill bar; icon-only items, current item = white capsule with icon + label; labels kept for screen readers | Health tab (no route) |
| Home | Greeting with initial avatar, bell → real updates with unread count, "Our services" cards for enabled visit types, support panel → /help, emergency notice kept | Branch pill, doctor/clinic carousels with ratings, home-care/online cards while modules are off |
| My Appointments | Title with icon, Upcoming / History segmented links, cards with text status pill, clinician, service, date | Pending tab (no separate state list), chat, call, review, prescription buttons |
| Doctor profile / slots | Weekday + day-number chips, three-column rounded time grid | Patient/review counts, ratings, "About doctor", fee bar with "Select time" (two-step flow pending approval) |
| Sign-in / register / OTP | — (pages belong to the identity provider, not this app) | All |
| Notifications, Health, Profile/settings, FAQ, About | — (next slices) | — |

## Slice 1d — plum branding + select-then-confirm booking (owner decision 2026-12-01; run `fs4`, 23:57–00:00 UTC)
Gates: lint/typecheck/build 0; unit 85; integration 173/173; E2E 57 (Chromium projects). Firefox/WebKit, devices NOT RUN.
- Plum: synthetic tenant A seed `#8A0F8E` / `#6A0B6D` (CLAUDE.md updated with the decision). Existing databases keep their
  published config; local DBs were rebuilt. Tests now assert plum (`api-isolation`, `branding.spec`).
- Select-then-confirm: tapping a time only selects it (`aria-pressed`, no request); a sticky bar above the tab bar shows the
  total and "Continue with {time}" (disabled until a time is chosen). Continue performs the existing server hold or
  reschedule; review, confirmation, reconciliation and offline rules unchanged. Seven existing specs gained the Continue step.
- New test proved red against the previous flow (Continue missing), then green; asserts zero POSTs before Continue, one after.

## CI — GitLab pipeline 3140612786 (2026-12-02, commit `619c3a2a`, tree identical to local `73c10c4`)
The branch was recreated on GitLab through the API (no git credential in the session); the root tree hashes were compared with
`git ls-tree 73c10c4` and match. CI ran as the technical account `hospitalia-tech`.

| Job | Result |
|---|---|
| `checks` (18550859845) | passed |
| `full-stack` (18550859846) | passed — E2E 57/57 (Chromium projects) |
| `e2e-cross` first run (18550859847) | **failed** — Firefox 41/41; WebKit 40/41: `branding-admin.spec.ts:43` domain claim (QA-09) |
| `e2e-cross` retry (18551203654) | passed — Firefox 41/41, WebKit 41/41 |

- All six frontend-shells tests passed on Firefox and WebKit in both runs.
- QA-09 is intermittent, outside this slice's changes, and has no confirmed cause; the retry pass is recorded, not treated as a fix (R-28).
- Still NOT RUN: real devices, screen readers, iOS Safari / Home Screen (R-24).

## QA-09 fix — input entered before the page finishes loading (2026-12-02, local runs `fs5`)
Root cause and repro: `docs/qa/defect-register.md` QA-09. Fix: `useEarlyInput` (`packages/web-bff/src/early-input.ts`) snapshots every control
whose value differs from the server-rendered default and replays them one per render through the form's own `onChange`; `error.VALIDATION_FAILED`
added (EN/AR). Test technique (`tests/e2e/early-input.spec.ts`): the app's JS chunks are held back (CSS is not, so the page renders as on a slow
connection), the person acts on the server HTML, then the test waits until React owns the element and checks what the form actually uses.

Per-form evidence (Chromium; each step observed failing before its form was wired, then passing):

| Form (component) | Early action | Failing before (observed) | After |
|---|---|---|---|
| Domain claim (`ClaimDomainForm`) | type hostname, choose surface | body `{"hostname":"","surface":"patient"}` | typed values sent; TXT shown |
| Validation message | submit `localhost` | "Something went wrong" | specific message |
| Branding draft (`ConfigEditor`) | type English name | preview kept the old name | preview shows it |
| Onboard clinician (`OnboardForm`) | choose member, type names | default member, empty names | chosen values sent |
| Link login (`LinkLoginForm`) | choose member | default member sent | chosen member sent |
| Add credential (`AddCredentialForm`, inside native `<details>`) | open details, type licence/authority/date | all fields empty | typed values sent |
| Working hours (`WorkingHoursForm`, native `<details>`, no JS) | open details, tick Sunday | times stayed disabled (tick lost) | times enabled; Sunday 09:00–13:00 sent |
| Privacy request (`PrivacyRequestActions`) | choose "Completed" | default resolution sent | chosen resolution sent |
| Notification choices (`NotificationPreferencesForm`) | toggle reminders | old value saved | toggled value sent |
| Booking (`BookingFlow`) clinician | choose clinician | reset to "any" on first re-render | kept |
| Booking (`BookingFlow`) day | choose a day | (masked by the clinician step) — proven by mutation: radio replay disabled → fails | kept |
| Edit profile (`EditProfile`) | — | not affected: the form is not in the server HTML (opens on demand); asserted in the test | unchanged |

Mutating requests are captured and aborted (no records written except the synthetic rows the spec inserts and removes).

Gates (fresh, after all changes): build 0; lint 0; typecheck 0; unit 85/85; integration 173/173 (first full run 172/173 → QA-10, fixed,
deterministic repro with `--sequence.seed=3`); E2E 59/59 on the Chromium projects. Firefox/WebKit: CI only (QA-03) — see the next CI section.

## CI — pipeline 3140788071 (2026-12-02, commit `be4e0881` = local `9ce1ad5`, QA-09 fix)
| Job | Result |
|---|---|
| `checks` (18552121086) | passed |
| `full-stack` (18552121087) | **failed** — E2E 58/59 (Chromium projects): `parity-gaps.spec.ts:186` GAP-02/03 → **QA-11** (product race, root-caused and fixed below; not a flake) |
| `e2e-cross` (18552121088) | passed — Firefox and WebKit 43/43 each (41 + the two `early-input` tests) |

## Advisor brief items (local runs `fs6`, 2026-12-02) — each new test seen failing before its fix
| Item | Failing-first evidence | Now |
|---|---|---|
| R-27 / Duo (b): per-client throttling (D-02) | integration: second person at the clinic got 429 (all keyed on the BFF peer); unit: canonical string and proxy/server forwarding missing | 4 integration + 4 BFF/API unit test files pass; mutations caught: API trusting an unsigned client IP; proxy not forwarding it |
| Duo (a): DB role guard (D-04) | `postgres://postgres:secret@…` accepted | parsed-username allowlist; tests pass |
| Duo (c): restore runbook `worker_pw` | documentation (no executable test); compared with `infra/db/bootstrap.sql` variables | runbook + onboarding list `hl_worker`; drill (AT16) not run |
| Duo (d): host-denial audit sampling (D-05) | 40 requests → 40 audit rows | 1 row; sampler unit tests (per-host, global cap, bounded memory) |
| Duo (e): OpenAPI role summary | summary named `clinical_supervisor` | names exactly the schema's roles; `docs/openapi.json` regenerated (1 line) |
| Duo (f): ESLint boundary (D-06) | `../../domains/catalog/catalog.controller.js` not flagged | flagged; infra folders and `index.js` allowed; `pnpm lint` 0 |
| QA-11: stale profile save | Save enabled while the newer version was still loading | disabled until the refresh completes |

Gates (fresh, after all of the above): build 0; lint 0; typecheck 0; unit 100/100; integration 179/179; E2E 59/59 (Chromium projects).
Firefox/WebKit: next CI run.

## CI — pipeline 3140852649 (2026-12-02, commit `d3f8801d` = local `788625e`: R-27, Duo fixes, QA-11)
| Job | Result |
|---|---|
| `checks` (18552551406) | passed (lint, typecheck, unit, build) |
| `full-stack` (18552551407) | passed — E2E 59/59 (Chromium projects) incl. GAP-02/03 with the held refresh (QA-11) |
| `e2e-cross` (18552551408) | passed — Firefox and WebKit 43/43 each |

All three jobs green on the first run, no retries. Still NOT RUN: real devices, screen readers, iOS Safari / Home Screen (R-24); AWS staging
checks from decisions D-13/D-14 (ingress hop count, `x-forwarded-proto`).

## Duo thread verification (decision D-25, 2026-12-02, read live via the GitLab API)
| Thread | Duo asked | Implementation on this branch | GitLab state |
|---|---|---|---|
| MR!1 rate limit (`50fc6f00`) | key on a trusted forwarded client IP or per session; also callback and availability limiters | BFF-signed client IP; login, callback and availability keyed on it (D-02) | unresolved |
| MR!1 DB guard (`b6d24fd2`) | parse the URL and compare the username | parsed-username allowlist `hl_app`/`hl_worker` (D-04, stricter) | unresolved |
| MR!1 host audit (`2359b952`) | rate-limit or sample, e.g. one row per host per minute with a counter | exactly that, plus a global cap and bounded memory (D-05) | unresolved |
| MR!1 OpenAPI (`ab483ee4`) | fix the summary, regenerate the JSON | done; test ties the summary to the schema's roles | unresolved |
| MR!2 restore runbook (`f661287a`) | add `worker_pw`; list `hl_worker` in runbook §1 and §3 and onboarding §2 | all done (plus §4 checks) | unresolved |
| MR!2 ESLint boundary (`7940bfd4`) | limit the exemption to http, db, config, shared | regex rule; test (D-06) | unresolved |

Threads remain unresolved because MR!1/MR!2 are merged; the fixes reach `main` with this branch. No thread was replied to or resolved.

## CIDR trusted proxies (D-17, 2026-12-02)
`apps/api/src/http/trusted-peers.test.ts` seen failing (module missing), then passing: exact and CIDR entries, IPv4/IPv6, IPv4-mapped peers,
host forwarding only from inside a trusted range, malformed entries and production `/0` rejected at start-up. Full gates (fresh): build 0;
lint 0; typecheck 0; unit 103/103; integration 179/179; E2E 59/59 (Chromium). A first run hit `ECONNREFUSED 5432` (PostgreSQL stopped by a
worker restart — environment, no test ran); rerun after starting PostgreSQL.

## CI — pipeline 3140937164 (2026-12-02, commit `810d4c34` = local `717c3d7`, CIDR trusted proxies D-17)
`checks` passed; `full-stack` passed; `e2e-cross` passed. All green on the first run.

## Branch model, slice 1 — backend (D-22, D-27…D-30; local runs `br1`, 2026-12-02)
RED first: `tests/integration/branches.test.ts` 8/8 failing (no table, no endpoints). GREEN after migration `0013_branches.sql`, seed, contracts,
catalog `GET /api/v1/branches`, availability `branchId` filter and per-slot `branchId`, hold/reschedule taking the slot's branch, appointment
`branch`, admin `GET/POST /api/v1/admin/branches` and `PUT /api/v1/admin/branches/{id}`, per-period `branchId` in admin working hours.
One assertion corrected during GREEN: the test expected HTTP 400 for an extra `branchId` in the hold request; the API's contract for strict
schema violations is 422 `VALIDATION_FAILED` — the assertion now checks the error code.

| Test | Proves |
|---|---|
| one default branch per tenant; no rule/booking without a branch | migration backfill + default trigger |
| public list | only this tenant's active branches |
| availability by branch | every slot names its branch; filter works; another tenant's branch id returns nothing |
| hold | branch comes from the slot; a client-supplied branch is rejected |
| admin CRUD | create, unique code (CONFLICT), versioned edit (STALE_VERSION), deactivation hides it, default cannot be deactivated |
| authorization | patient denied; other tenant's branch NOT_FOUND |
| working hours | saved per branch; other tenant's branch refused |
| RLS | tenant B context cannot read tenant A branches |

Gates (fresh): build 0; lint 0; typecheck 0; unit 103/103; integration 187/187 (179 + 8); E2E 59/59 (Chromium; run before a lint-only refactor
that keeps the SQL identical — CI re-runs all engines).

## Branch model, slice 2 — UI (D-22; local runs `br2`, 2026-12-02)
RED first: `tests/e2e/branches.spec.ts` 2/2 failing (no branch choice in booking; no Branches page). GREEN after: patient booking "Branch" choice
(only with more than one active branch) that narrows times and clinicians, branch on the review and appointment pages; admin **Branches** page
(Operations group: list, add, deactivate/reactivate; the default has no deactivate); per-day branch in the working-hours form.
Gates (fresh): lint 0; typecheck 0; build 0; unit 103/103; integration 187/187; E2E 61/61 (59 + 2, Chromium projects).

## CI — pipeline 3141001935 (2026-12-02, commit `05220c58` = local `744dae6`, branch model slice 1)
`checks` passed; `full-stack` passed; `e2e-cross` passed (Firefox and WebKit). All green on the first run.

## Patient search API (D-23, D-31…D-34; local runs `ps1`, 2026-12-02)
RED first: `tests/integration/patient-search.test.ts` 5/5 failing (404: no endpoints); domain test for `patient.search` failing without the
matrix change (checked by reverting it). One test-setup bug fixed during RED (two synthetic users shared an IdP subject).

| Test | Proves |
|---|---|
| admin search | partial name, Latin and Arabic, tenant-wide; results carry only id, given and family name |
| clinician search | only patients with a booking with that clinician |
| denial | patient session and an admin on the patient host refused; tenant B admin sees none of tenant A's patients |
| audit / validation | one `patient.search` audit row per search, without the query text; a 1-character query is refused |
| rate limit | 429 within 32 searches by one user |
| permission matrix | only provider and tenant_admin hold `patient.search` |
Gates (fresh): build 0; lint 0; typecheck 0; unit 104/104; integration 192/192 (187 + 5); E2E 61/61 (Chromium projects).

## CI — pipeline 3141044683 (2026-12-02 03:32 UTC, commit `e4879930` = local `0fc54e1`, branch slice 2 + search API)
`checks` passed. `full-stack` **failed**: integration 189/192; the 3 failures are QA-12, a clock-dependent fixture bug in `booking.test`, unrelated to
search (it fails for any commit run 03:30–04:30 UTC). `e2e-cross` **failed**: WebKit 45/45 passed; Firefox 43/45, the 2 failures are test races
with a post-save page refresh (QA-13). Not re-run: each failure was root-caused and fixed below; a retry would not be proof (R-28).

## Patient search screens and CI fixes (D-35…D-38, QA-12…QA-14; local runs 2026-12-02 03:36–03:51 UTC)
RED first, each seen failing for the expected reason:
- API to POST (D-35): `patient-search.test.ts` 6/6 failing (POST route missing; the GET form still answered) → 6/6 passing.
- Screens: `tests/e2e/patient-search.spec.ts` 3/3 failing (no `/patients` pages) → 3/3 passing.
- Admin header at 320 px (QA-14): `frontend-shells.spec.ts` admin shell failing (scroll width 332 > 320) → passing.
- QA-12: the existing test failed at 03:43 UTC in both file orders → 193/193 at 03:44 UTC after the fixture change.
- Arabic plurals: catalogue test plus new plural test (1, 2, 3, 11) passing.

| Test | Proves |
|---|---|
| admin search screen | tenant-wide results; status "2 patients found"; empty result message; address bar stays `/patients`; no request URL contains the name; axe clean |
| clinician search screen | only the clinician's own patient; "My patients" marked current; axe clean |
| Arabic, 320 px, keyboard | RTL; a 1-letter query gives one localised error alert and keeps focus in the field; Arabic name found; Arabic plural; no sideways scroll; axe clean |
| names never in a URL (API) | `GET …/search?q=` is 404 on both surfaces; extra body fields are refused |

Gates (fresh): build 0; lint 0; typecheck 0; unit 105/105; integration 193/193; E2E 64/64 (Chromium projects). Firefox and WebKit: next CI run.

## CI — pipeline 3141090922 (2026-12-02 03:55 UTC, commit `83820f09` = local `dd16dec`, search screens + CI fixes)
`checks` passed. `e2e-cross` **passed**: Firefox 48/48 (both QA-13 failures gone), WebKit 48/48. `full-stack`: integration **193/193 at 03:57 UTC**,
inside the 03:30–04:30 window where QA-12 failed, confirming that fix in CI; E2E **62/64 failed** — the QA-13 helper (waiting for the refresh's
network response) hung on Chromium in both tests that use it. Not re-run; root-caused and replaced (D-44), which also exposed QA-16. Overall: failed.

## Clinical-owner release acceptance (D-24, D-39…D-44, QA-16, QA-17; local runs 2026-12-02 03:58–04:19 UTC)
RED first, each seen failing for the expected reason: record tests 5/5 (no table, no seeded supervisor); API tests 7/7 (404); permission matrix
(no permissions); screen 3/3 (no page); gate 3/3 (no module); GAP-01 with the held refresh (Save enabled mid-refresh, QA-16).

| Test | Proves |
|---|---|
| record (`release-acceptance.test.ts`) | seeded supervisor holds a verified in-date licence; only the supervisor can insert; one per tenant and release; UPDATE/DELETE refused for the app role (no grant) and for the owner (trigger); readable by the tenant's admins and supervisors only, never by another tenant |
| API | supervisor view with release, blockers and licence, `no-store`; admin read-only (`ROLE`), clinician 403; mismatched release refused; sign-in older than 10 min → `STEP_UP_REQUIRED`; expired licence → `LICENCE_NOT_VALID`; accept records user, licence snapshot and statement, audited, not repeatable; tenant B sees nothing; no configured release → nothing to accept |
| gate (`release-gate.test.ts`) | fails naming missing tenants; passes when all active tenants accepted; suspended tenant not waited for; `pnpm release:gate` exits 1 / 0 / 2 |
| screen (`release-acceptance.spec.ts`) | admin read-only with blockers; Arabic 320 px step-up → sign in again → acceptance offered; supervisor confirms the statement, accepts, sees "Accepted", persists after reload; axe clean throughout |
| boot check | 14 domain modules; release routes registered |

Pitfall recorded: `pnpm --filter … exec` reports every failure as exit 1; the gate test uses `pnpm release:gate`, which keeps 0/1/2.

Gates (fresh, 04:19 UTC): build 0; lint 0; typecheck 0; unit 106/106; integration 208/208; E2E 67/67 (Chromium projects). Firefox and WebKit: next CI run.

## CI — pipelines 3141202726 and 3141240262 (2026-12-02)
- 3141202726 (commit `ad0d1554` = local `fa8d4ab`, release acceptance): `checks` passed; `full-stack` passed; `e2e-cross` **failed** — WebKit 51/51,
  Firefox 50/51: the GAP-02/03 profile test's navigation was aborted mid-refresh. Not re-run; root cause was a product race (QA-18).
- 3141240262 (commit `882ba5b0` = local `a3178f4`, QA-15 + QA-18): **passed** — `checks`, `full-stack` (Chromium), `e2e-cross` (Firefox, WebKit).
  Local at the same commit: integration 208/208, E2E 67/67 (Chromium projects).

## Architecture revision batch 1 (D-45, ADR-0013…ADR-0020; local runs 2026-12-02 05:30–06:45 UTC)
Review: three independent read-only reviews (edge/trust, API/database, web apps/records), 44 findings; every high-severity finding was
re-checked in the code before use (E-1, E-2, W-1, W-2, W-5, D-1 with a real query plan: Seq Scan + Sort on every audited write, D-8).

RED first, each seen failing for the expected reason, then GREEN:
- `tests/integration/architecture-revision.test.ts`: E-1 (callback without/with a wrong binding cookie refused, pending sign-in not
  consumed), E-10 (Clear-Site-Data), D-1 (trigger source), D-8 (another clinician's licence, mismatched reference), D-11 (indexes) — 7 of 9
  failing before; 9/9 after.
- `tests/e2e/release-acceptance.spec.ts` W-2; `tests/e2e/encounters.spec.ts` W-1 (held refresh); `tests/e2e/early-input.spec.ts` W-1 (note
  typed before hydration — failing with the fix stashed, passing with it).
- Unit: `alert-usage` (widened, failing on exactly the two remaining nested regions), `server-only-markers`, proxy E-6/E-12, HSTS, API_HOST,
  W-6 message, `forwardedProto` precedence.

Regression caught by the gate before any push: the first E-6 version inferred https from `NODE_ENV`; `next start` always runs as production,
so every sign-in E2E failed with `invalid_redirect_uri`. Root-caused from the stuck page, fixed by making `PUBLIC_PROTO` explicit
(commit `6ccfd39`), full suite re-run.

Gates (fresh, 06:45 UTC, commit `6ccfd39`): build 0; lint 0; typecheck 0; unit 117/117; integration 213/213; E2E 70/70 (Chromium projects).
Firefox and WebKit: next CI run.

## CI — pipeline 3141527095 (2026-12-02 06:59 UTC, commit `7610ccf0` = local `f2438a2`, architecture revision batch 1)
`checks` passed; `e2e-cross` **passed** (Firefox, WebKit); `full-stack` **failed**: integration 213 tests passed but 1 of 24 files failed to
load (QA-23, `server-only` in a module the integration suite imports). **Correction:** the batch-1 local evidence above says
"integration 213/213"; that run had the same failed file — the filter read test counts only. Fixed and re-run with file-level summaries:
lint 0; typecheck 0; unit 24/24 files, 117 tests; integration 24/24 files, 217 tests (the 4 throttle tests now load). QA-22 (outbox batch
order) found and fixed in the same pass. E2E unchanged since 70/70 (only test infrastructure changed). Next CI run follows.

## CI — pipeline 3141607252 (2026-12-02 07:24 UTC, commit `a7b6e443`, QA-22/QA-23 fix) — **passed on all engines**
`checks` passed. `full-stack`: integration **24/24 files, 217 tests**; E2E **70/70** (Chromium projects). `e2e-cross`: WebKit **54/54**;
Firefox passed (the job fails if either engine fails). Read at file level (`Test Files`, `Failed Suites`), per QA-23.
Architecture revision batch 1 (D-45, ADR-0013…ADR-0020) is green on all engines.

## Architecture revision batch 2 — slice 1: one save-and-refresh pattern (W-3/W-12, ADR-0019 §4)
RED first: `refresh-usage.test.ts` failed on the twelve bare `router.refresh()` calls; `write-refresh.spec.ts` (13 tests, one per write
site, each holding the post-write refresh) failed with the control still enabled — 10 in the first run, the three that depend on an
earlier step (rollback, new draft, privacy handling) then made self-contained and seen failing on their own. GREEN: 13/13 twice, retries 0.
Local gate (commit `1ea8af7`, slices 2–3 stashed): lint 0; typecheck 0; unit 25/25 files, 118 tests; integration 24/24 files, 217 tests;
build 0; Chromium E2E 67/67. Found and fixed on the way: QA-24 (clock-dependent booking fixture), QA-25 (W-3 domains left in hl_test).

### CI — pipeline 3141801914 (2026-12-02 08:22 UTC, commit `3389a8b6` = local `1ea8af7`; part 1 `b5368b5f` [skip ci]) — **failed (WebKit, 1 test)**
`checks` passed. `full-stack`: integration **24/24 files, 217 tests**; E2E **83/83** (Chromium, PWA, mobile projects). `e2e-cross`: **Firefox 67/67**; **WebKit 66/67** — "patient chooses a branch" refused its hold
("that time was just taken"). Root cause (QA-27, not related to this batch): the test ran 08:29:57.8–08:30:05 UTC, across the 30-minute
lead-time cutoff of the 11:00 Cairo slot it had picked; the server's refusal was correct. Fixed in the tests (next listed day) together
with QA-26 (an unguarded step-up sign-in start); the next pipeline carries both.

## Architecture revision batch 2 — slice 4: database speed-ups, measured first (ADR-0016)
Measurement (`docs/test-evidence/2026-12-02-db-measurement/`): ~100k synthetic bookings in a disposable clone; the RLS helper calls on
`app.bookings` ran per row — admin 30-day metrics 1,128 ms, status-filtered admin list 427 ms. Applied only what that justifies: migration
`0016_rls_initplan_bookings.sql` (scalar-subquery helpers, evaluated once per statement) → 7.2 ms and 4.5 ms; same access rules. Not applied:
D-4 (hold expiry measured ~5 ms), D-10 (needs a load test), D-9 (not a speed change).
RED first: `tests/integration/rls-initplan.test.ts` 3/3 failing, then 3/3 passing after 0016. Local gate: lint 0; typecheck 0; unit 28/28
files, 127 tests; integration 27/27 files, 229 tests (RLS and API isolation suites unchanged and passing); Chromium E2E 71/71.

### CI — pipeline 3142078138 (2026-12-02 09:24 UTC, commit `e6759fb7`; slices 2–3, QA-26, QA-27) — **failed (WebKit, 6 tests)**
`checks` passed. `full-stack`: integration **26/26 files, 226 tests**; E2E **87/87** (Chromium, PWA, mobile). `e2e-cross`: **Firefox 71/71**;
**WebKit 65/71** — six sign-in tests timed out in the QA-26 helper, which waited for a response event WebKit does not report (QA-28). The
QA-27 branch test passed on WebKit. Fixed by waiting on visible state; the next pipeline carries the fix together with slice 4.

## CI — pipeline 3142395293 (2026-12-02 10:32 UTC, commit `196e59e1` = local `0ca5aee`; batch 2 slices 1–4, QA-28, QA-29) — **passed on all engines**
`checks` passed. `full-stack`: integration **27/27 files, 229 tests** (includes `rls-initplan`, `health`, `members`); E2E **87/87** (Chromium,
PWA, mobile). `e2e-cross`: **Firefox 71/71** (4.1 min); **WebKit 71/71** (4.2 min — the QA-28 proof: the sign-in tests that hung in
3142078138 pass, and the job is back to its normal duration). Read at file level (`Test Files`, per-engine totals), per QA-23.
Architecture revision batch 2 (ADR-0014 §10, ADR-0016 §3, ADR-0017 §6, ADR-0019 §4) is green on all engines.

## CI — pipeline 3142930956 (2026-12-02 12:29 UTC, commit `b32842a1` = local `4fa77cf`; prioritised slices 1–2: D-46 supervisor nav, D-47 PWA update gate) — **passed on all engines**
`checks` passed. `full-stack`: integration **28/28 files, 233 tests** (adds `release-update-gate`); E2E **90/90** (Chromium, PWA incl.
`pwa-release-gate`, mobile; 5.8 min). `e2e-cross`: **Firefox 73/73** (5.0 min); **WebKit 73/73** (4.4 min), both including `admin-nav`.
No retries or flaky marks. Read at file level (`Test Files`, per-engine totals), per QA-23.

## Local — prioritised slices 3–4 (2026-12-02, this container; Chromium only, Firefox/WebKit run in CI `e2e-cross`)
- Slice 3 (batch 3, commit `6c7123b` = GitLab `340144f8`): unit **30/30 files, 132 tests**; integration **28/28, 233**; all Chromium projects
  **95/95**. `batch3-writes.spec.ts` (5) and `live-status-usage.test.ts` seen failing first.
- Slice 4 (V-02, D-48): `auth-time.test.ts` unit RED (module missing; then 5 min vs ADR's 2 min) → GREEN 5/5; `tests/integration/auth-time.test.ts`
  RED with the session change reverted ("expected undefined to be 'STEP_UP'") → GREEN 3/3; `tests/e2e/auth-time.spec.ts` RED without
  the change (`max_age` null) → GREEN, which also proves the dev IdP (oidc-provider 9.15.1) reports `auth_time`. Full gate: unit **31/31 files,
  137 tests**; integration **29/29, 236**; all Chromium projects **96/96**. No retries.

## CI — pipeline 3143015785 (2026-12-02 12:47 UTC, commit `340144f8` = local `6c7123b`; prioritised slice 3: W-15, W-4, W-5) — **passed on all engines**
`checks` passed. `full-stack`: integration **28/28 files, 233 tests**; E2E **95/95** (Chromium, PWA, mobile; 5.6 min). `e2e-cross`:
**Firefox 78/78** (4.5 min); **WebKit 78/78** (4.8 min), both including the five `batch3-writes` tests. No retries. Read at file level, per QA-23.
GitLab pushes are now held until Mohamed asks (owner instruction, 2026-12-02, to save GitLab compute). V-02 (`03b5292`) pushed as `331c7aff` on Mohamed's approval; pushes are made only on request.

## CI — pipeline 3143159330 (2026-12-02 13:17 UTC, commits `331c7aff` [skip ci] + `06085e05` = local `03b5292` + `9ee699d`; slice 4: V-02 / D-48) — **passed on all engines**
`checks` passed. `full-stack`: integration **29/29 files, 236 tests** (adds `auth-time`); E2E **96/96** (Chromium, PWA, mobile; 5.8 min, adds
`auth-time.spec`). `e2e-cross`: **Firefox 79/79** (4.2 min); **WebKit 79/79** (4.7 min), both including `auth-time.spec`. No retries.
Read at file level, per QA-23. All four prioritised slices are green on all engines. Record pushed as `e12ed714` [skip ci] on Mohamed's approval.

## Local — group 1 safe fixes (2026-12-02, this container; Chromium only, Firefox/WebKit run in CI `e2e-cross`)
- E-14 log hygiene: `apps/api/src/http/log.test.ts` RED 4/4 (message logged, `errorFields` missing, five call sites) → GREEN 4/4.
- W-13 language switch: `tests/e2e/lang-switch.spec.ts` RED 2/2 (both pages went to `/`) → GREEN 2/2;
  `packages/web-bff/src/catalogue-usage.test.ts` RED (`create-profile-form.tsx` private copy) → GREEN.
- W-6 admin labels: `packages/web-bff/src/admin-labels.test.ts` RED 3/3 (14 missing labels; six raw-code sites) → GREEN 3/3; the scan was
  re-checked against the old providers page and still flags it.
- D-12 table ownership: `apps/api/src/table-ownership.test.ts` RED (three cross-domain writes) → GREEN.
- W-8 and ADR-0006/0008: documentation only.
- Full gate: lint, typecheck exit 0; unit **35/35 files, 146 tests**; integration **29/29, 236**; build exit 0; all Chromium projects
  **98/98**. No retries. Not yet pushed (pushes on Mohamed's request only).

## Local — D-50 session lifecycle (2026-12-02, this container; Chromium only)
- `tests/integration/session-lifecycle.test.ts` RED 5/6 (no per-surface limits; admin lasted 12 h; no rotation function) → GREEN 6/6.
- `tests/e2e/session-timeout.spec.ts` RED 2/4 (no warning on clinician/admin) → GREEN 4/4 (warning at 13 min, "Stay signed in" touches the
  session and restarts the clock, no warning for patients, a new sign-in retires the presented session).
- Full gate: lint, typecheck exit 0; unit **35/35, 146**; integration **30/30, 242**; build exit 0; all Chromium projects **102/102**.
  Firefox/WebKit: not run (CI).

## CI — pipeline 3144535424 re-run (2026-12-02 18:4x UTC, commit `df59f91`; group 1 safe fixes) — **passed on all engines**
The first attempt (17:53 UTC) failed instantly with empty logs: hospitalia-group's CI minutes were at zero (D-57). Re-run on the advisor's
approval after the 1,000-minute pack: `checks` passed. `full-stack`: integration **29/29 files, 236 tests**; E2E **98/98** (Chromium, PWA,
mobile; 5.8 min, includes `lang-switch.spec`). `e2e-cross`: **Firefox 81/81** (4.4 min); **WebKit 81/81** (4.7 min). No retries.

Note (2026-12-02 19:00 UTC): the pushes of `f5e8a7d` and `8882246` started no CI run — GitLab skips a pipeline when the head commit message
contains the skip marker anywhere, including in explanatory text. The approved D-50 CI run is started by the next commit instead.

## Local — D-51 items 6, 8, 9 (2026-12-02, this container; Chromium only)
- (6) `packages/web-bff/src/config.test.ts` RED (module missing; then key id) → GREEN 9/9. Runtime check: `next start` with an http API
  URL to a network host, a short secret and no key id logged `bff_config_invalid` naming only the variables and **exited with code 1**.
- (8) Unit vectors shared by both sides RED → GREEN (11); `apps/api/src/config/env.test.ts` RED 5 → GREEN 7/7;
  `tests/integration/hmac-v2.test.ts` RED 4/6 → GREEN 6/6 (body, proto, surface, unknown key, v1 transition). The whole E2E suite runs
  with per-surface v2 keys and v1 refused.
- (9) `tests/integration/client-ip-unresolved.test.ts` RED (no log) → GREEN.
- Full gate: lint, typecheck exit 0; unit **36/36, 161**; integration **32/32, 249**; build exit 0; all Chromium projects **102/102**.
  Firefox/WebKit: not run (CI).

## CI — pipeline 3144790344 (2026-12-02 19:00 UTC, `4183228`; D-50) — **FAILED: 1 test, root-caused and fixed locally**
`checks` passed. `full-stack`: Chromium **101 passed, 1 failed**; `e2e-cross`: Firefox passed, **WebKit 84 passed, 1 failed** — the same
test both times: `session-timeout.spec.ts` "clinician: warned 2 minutes before…". **Root cause:** the test moved the fake clock before the
page had hydrated and armed its timers, so on slower CI machines the warning was still 12 fake minutes away. Reproduced locally by
navigating with `waitUntil: 'commit'` (same error). **Fix:** the notice marks `<html data-session-watch="armed">` once its timers run; the
test navigates early on purpose and waits for that mark before moving time. Local: 4/4 three consecutive runs (not retries). The product
behaviour was not at fault. To be confirmed in the next CI run.

## Local — D-51 item 7 edge Terraform (2026-12-02, this container)
- Terraform 1.17.3 and AWS provider 6.74.0 downloaded from releases.hashicorp.com, **SHA-256 verified against HashiCorp's SHA256SUMS**;
  the provider is installed from a local filesystem mirror because `registry.terraform.io` is not reachable from this environment
  (no allowlist change made).
- `terraform fmt -check`: clean. `terraform validate`: "Success! The configuration is valid."
- `terraform test` (mock provider, plan only): **3/3 passed**. Seen failing first: one assertion exposed that the mock leaves the managed
  cache-policy data source's id null — ruling: use AWS's fixed, published managed-policy IDs as constants. Mutation check: with XFF
  `preserve` and the ALB open to 0.0.0.0/0, the run failed on both assertions with their messages.
- CI job `terraform-edge` added (runs only when `infra/terraform/**` changes); not yet run in CI.

## Local — CTO-assessment decisions (2026-12-02 21:22 Cairo round; Chromium only)
- D-50 amendment (clinician 8 h): `session-lifecycle.test.ts` RED 2 → GREEN 6/6.
- D-51 additions: 90-day v1 sunset `env.test.ts` RED → GREEN 8/8; `thin-bff.test.ts` 6/6 (guard; self-check detects a planted violation).
- D-53 addition: `audit-phi.test.ts` 1/1 (no name or date-shaped value in any audit event; self-check finds a planted name and date —
  it also caught a mistake in the test's own plant before it was corrected).
- Full gate: lint, typecheck exit 0; unit **37/37, 168**; integration **33/33, 250**; build exit 0; all Chromium projects **102/102**.

## CI — pipeline 3144883521 (2026-12-02 19:19 UTC, `4da87a8`; D-50 race fix + D-51 items 6, 8, 9) — **FAILED: 1 Firefox test; root cause open**
`checks` passed. `full-stack`: integration **32/32 files, 249 tests**; E2E **102/102** (Chromium, PWA, mobile; 6.8 min). `e2e-cross`: **WebKit 85/85**; **Firefox 84 passed, 1 failed** —
`patient-settings.spec.ts` "patient downloads own data … admin acknowledges and closes it": the axe check right after "Acknowledge" found
`document-title` (the admin page had no `<title>` at that moment). The **D-50 warning tests passed on all three engines** (race fix
confirmed in CI). The same test passed on Firefox in pipeline 3144535424. Investigation so far: a Chromium probe saw no title gap across
six in-place refreshes; Firefox is not installed in this container and the CI snapshot was overwritten by the WebKit run. Root cause **not
yet established**; not retried.

## CI — pipeline 3144957089 (2026-12-02 19:40 UTC, `2c71376`; edge Terraform, D-50 amendment, D-51 additions, PHI-in-audit) — **passed on all engines**
`checks` passed. **`terraform-edge` passed** (first CI run: fmt, init, validate, test). `full-stack`: integration **33/33 files, 250 tests**;
E2E **102/102** (Chromium, PWA, mobile; 6.8 min). `e2e-cross`: **Firefox passed** (including the privacy test that failed in 3144883521);
**WebKit 85/85**. No retries.

## Local — D-60 slice 1 shared rate limiting (2026-12-02; real Valkey 7.2.14, Chromium only)
- `tests/integration/shared-limiter.test.ts` RED (module missing; then cold-start connection bug) → GREEN 9/9, three consecutive runs, and
  11/11 together with the API test in CI-like mode (shared Valkey via `TEST_VALKEY_URL`). The sliding-window test was first written
  starting at a random point in the window (timing-dependent, banned by D-59) and now aligns to a window start.
- `tests/integration/rate-limit-shared-api.test.ts` RED (memory mode refused 20 — the old module-wide limiter was shared inside the test
  process) → GREEN 2/2 after the limiter became one per app.
- `apps/api/src/config/env.test.ts` 9/9; a mutation removing the production TLS rule fails the new test.
- Full gate: lint, typecheck exit 0; unit **38/38, 176**; integration **35/35, 261**; build exit 0; all Chromium projects **108/108**.

## CI — pipeline 3145103078 (2026-12-02 20:20 UTC, `83fe96a`; dialog review fixes, ADR-0015 records, staging Terraform under aws/, cloud-neutral guard) — **passed on all engines**
`checks`, `terraform-edge` (both `aws/modules/edge` and `aws/envs/staging`), `full-stack` (integration and Chromium E2E) and `e2e-cross`
(Firefox and WebKit, **WebKit 91/91**) all passed; the dialog review tests ran on all three engines. No retries.
**R9 measurement:** the GitLab Duo review pipeline on the same push (3145103068, one `workload` job on a small SaaS runner) ran
**~4 min 11 s** (20:20:03 → 20:24:14 UTC) per push, alongside the MR pipeline's four jobs.
