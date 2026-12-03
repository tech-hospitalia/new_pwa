# Requirements and acceptance traceability

Source: `CLAUDE.md` v2.0 (greenfield). Evidence: `docs/test-evidence/2026-11-28-phase1.md`, `docs/test-evidence/2026-11-28-phase2.md`. Status values: `not-started`, `in-progress`, `implemented` (code exists),
`verified` (test evidence in `docs/test-evidence/`), `blocked`, `deferred`. "Verified" always cites evidence.

## Functional requirements (P0)

| ID | Outcome (summary) | Phase | Components | Acceptance | Status |
|---|---|---|---|---|---|
| F01 | Tenant provisioning, domain verification, branding preview/publish, roles, safe suspension | 1 (core), 4 (publish, domains) | `tenant_config_versions` + `publish_config()` (0008), `verify_domain()`/`revoke_domain()` (0009), admin Branding and Domains pages | AT01 | verified (integration + E2E, 2026-11-30): drafts, contrast-gated publish, rollback, DNS TXT verification, revoke; TLS activation is a platform step; tenant suspension UI not built |
| F02 | Branded sign-up/sign-in, verified contact/recovery, minimum profile, consent | 1–2 | dev IdP, auth, `sessions` (tenant+surface bound), `patients`, `consents` ledger | AT02, AT15 | verified for dev IdP: sign-in, self-enrolment, minimum profile, versioned append-only consent gating booking; verified contact/recovery depends on production IdP (V-02) |
| F03 | Bilingual service discovery/search/filter | 2 | `services`, `providers`, `provider_credentials`, catalog API, /services | AT01, AT13 | verified (integration + E2E); location filter n/a until home services |
| F04 | Slot selection, holds, confirmation, reschedule/cancel | 2 | `available_slots()`, `bookings` exclusion constraints, idempotency, /book | AT03, AT13 | verified (AT03 concurrency, idempotency, policy window, E2E); payment step n/a (payments disabled) |
| F05 | Patient dashboard | 2 | /appointments, notifications inbox | AT13 | verified (E2E); receipts/documents deferred (P1 secure documents) |
| F06 | Provider workspace, encounter draft/sign/addendum | 2 (schedule), 3a (encounters) | provider-web, provider API, `encounters` domain, migration 0007 | AT12, AT14 | encounters draft/sign/release/addendum/void verified (integration + E2E, 2026-11-30); clinical owner confirmation of D1/D2 pending; AT14 needs video |
| F07 | Private Stream audio/video | 3 | telemedicine | AT04–AT10, AT14, AT15 | **blocked** (vendor-verification.md) |
| F08 | Tenant operations | 2 | admin-web, admin API, `admin_set_role()` | AT02 | verified: metrics, services, credential verification, availability, bookings, scheduler role grants; provider onboarding UI deferred |
| F09 | Localized notifications via outbox | 2, 4 (preferences) | `outbox_events`, worker, `deliver_notification()`, `notification_preferences` (0010) | — | verified: outbox, retries/dead-letter, generic copy, preferences (email/SMS opt-in, reminders optional); external sending blocked (no approved vendor) |
| F10 | Least privilege, consent ledger, audit, DSR, retention | 1, 2, 4 | RLS, audit hash chain (0012), `privacy_requests` + `retention_purge()` (0011) | AT02, AT16 | verified (integration + E2E, 2026-11-30): own-data export, tracked erasure requests, retention job, audit chain verification; erasure execution manual and counsel-gated; AT16 restore drill not run |
| F-L1 (D-78) | Time-bound platform licence per clinic, issued and changed only from the HQ Super Admin tool, which also onboards a clinic (white-label to branded PWA) | not scheduled | proposal `docs/decisions/platform-licence-design-proposal-2026-12-03.md` | — | **design approved (D-80); two-person revoke/suspend (D-82); defaults 1 y / 30 d grace / 30 d notice (D-83); not built** |

## Acceptance tests

| ID | Summary | Applies | Test location | Status |
|---|---|---|---|---|
| AT01 | Per-domain branding; unknown domain rejected | P0 | `tests/integration/api-isolation.test.ts`, `tests/e2e/branding.spec.ts` | pass (catalog part Phase 2) |
| AT02 | No cross-tenant read/write/metadata leak; denial audited | P0 | `tests/integration/rls-isolation.test.ts`, `tests/integration/api-isolation.test.ts` | partial-pass (Phase 1 tables) |
| AT03 | Concurrent slot confirmation → one reservation | P0 | `tests/integration/booking.test.ts` (10 concurrent holds; DB exclusion; concurrent reschedule) | pass (payment compensation n/a: payments disabled) |
| AT04 | Authorized two-user sandbox call | P0 | Phase 3 | blocked |
| AT05 | Unrelated/cross-tenant user denied token/join | P0 | Phase 3 | blocked |
| AT06 | Lobby bypass yields no media | P0 | Phase 3 | blocked |
| AT07 | Expired/revoked access enforced | P0 | Phase 3 | blocked |
| AT08 | Reconnect/safe fallback | P0 | Phase 3 | blocked |
| AT09 | Recording/broadcast/transcription cannot be activated | P0 | Phase 3 | blocked |
| AT10 | Webhook forged/duplicate/out-of-order | P0 | Phase 3 | blocked |
| AT11 | Payment redirect never confirms payment | payment release only; payment routes fail closed now | `tests/integration/api-isolation.test.ts` (fail-closed) | pass (disabled scope) |
| AT12 | Signed note immutable; addendum attributable | P0 | `tests/integration/encounters.test.ts`, `tests/e2e/encounters.spec.ts` | **pass (automated, 2026-11-30)** |
| AT13 | Arabic RTL, 320px, keyboard booking/lobby | P0 | `tests/e2e/booking.spec.ts`, `branding.spec.ts` | booking scope pass (keyboard-only, 320px, axe); lobby part blocked with F07 |
| AT14 | Ended call closed; encounter unsigned | P0 | Phase 3 | blocked |
| AT15 | Sign-out/tenant switch leaves no identity/cache/context | P0 | `tests/e2e/auth.spec.ts`, `tests/e2e/pwa.spec.ts`, `tests/integration/api-isolation.test.ts` | partial-pass: Cache Storage cleared on sign-out (Chromium); media part blocked; real-device back/forward cases (3b-10) not run |
| AT16 | Backup/restore with tenant boundaries | P0 | `infra/scripts/restore-drill.sh` (Phase 5) | not-run |
