# Phase 4 — P0 gap closure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Owner instruction 2026-11-30: "open the merge request, then continue with Phase 4". Executed natively on `phase-4-gap-closure`,
> stacked on `feature/encounters-pwa-parity` (MR !3, not merged).

**Goal:** Close the P0 gaps that need no unapproved vendor: tenant configuration publishing (F01), domain verification (F01),
provider onboarding (F06/F08), notification preferences (F09), data-subject requests and retention (F10), BFF→API trust (R-14)
and a tamper-evident audit chain (R-08).

**Architecture:** Same modular monolith. New SQL migrations 0008+ (FORCE RLS, definer functions for cross-row invariants),
admin/patient API endpoints with Zod contracts and OpenAPI, admin-web and patient-web pages, PostgreSQL integration tests and E2E.

**Tech Stack:** as Phase 3 (PostgreSQL 16, NestJS 12, Next.js 16, Zod 4, Vitest 5, Playwright 1.63).

**Spec:** `CLAUDE.md` §4 (tenant config, roles), §5 F01/F08/F09/F10, §9 (audit, privacy); approved
`docs/superpowers/plans/2026-11-30-phases-2.5-to-6.md` Phase 4; `docs/superpowers/specs/2026-11-30-pilot-readiness-architecture-design.md`.

## Global Constraints
- Synthetic data only; no real notifications (email/SMS stay suppressed: no approved vendor), no real DNS/TLS changes.
- Tenant admin never gains clinical access; no new permission implies `encounter.*`.
- Every new tenant-owned table: `tenant_id`, FORCE RLS, composite FKs, tested as `hl_app`.
- No arbitrary CSS/HTML/JS in tenant config; colours hex-validated; publish blocked on WCAG contrast < 4.5:1.
- Secrets are references only; never editable or displayed in the admin UI.
- Feature flags stay server-enforced: blocked integrations (telemedicine, payments, notifications vendor, home services) remain off
  even when a tenant enables them.

## Review Focus
1. Two admins publish different drafts at once → exactly one published version; the other gets `STALE_VERSION` (Task 2 test).
2. Tenant A admin publishes/rolls back a config id belonging to tenant B → 404, tenant B unchanged (Task 2 test).
3. Domain claim of a hostname already used by another tenant → generic `CONFLICT`, no tenant disclosed (Task 3 test).
4. Patient data export never contains another patient's rows or clinical drafts/unreleased notes (Task 6 test).
5. Audit row edited directly in SQL (owner, triggers bypassed) → chain verification reports the first broken id (Task 7 test).

---

### Task 1: R-14 signed internal header BFF→API
**Files:** `packages/web-bff/src/internal-auth.ts` (+test), `packages/web-bff/src/proxy.ts`, `apps/api/src/http/internal-auth.ts` (+test), `apps/api/src/http/middleware.ts`, `apps/api/src/config/env.ts`.
- `signInternal(secret, {method, path, host, ts}) -> string` HMAC-SHA256 hex; header `x-hl-internal: <ts>.<sig>`.
- API: when `INTERNAL_PROXY_SECRET` is set, `X-Forwarded-Host` is honoured only with a valid signature ≤ 60 s old (timing-safe compare);
  `NODE_ENV=production` requires the secret at startup (fail closed). Tests: valid, wrong secret, stale ts, tampered path/host.

### Task 2: F01 configuration drafts, preview, publish, rollback
**Files:** `infra/db/migrations/0008_tenant_config_publish.sql`, `apps/api/src/domains/admin/config.controller.ts`, contracts, admin-web `/branding`.
- Definer `app.publish_config(p_id uuid, p_expected_published_version int)`: tenant_admin only; archives current published, publishes draft
  atomically; rejects when the published version moved (`STALE_VERSION`) or contrast fails (checked in API before call).
- Drafts: INSERT by tenant_admin (RLS), version = max+1; UPDATE only while `draft`. Rollback = new draft copied from an archived version, then publish.
- API: `GET /admin/config`, `POST /admin/config/drafts`, `PUT /admin/config/drafts/:id`, `POST /admin/config/drafts/:id/publish`,
  `POST /admin/config/versions/:id/rollback`. Audited. Secret refs copied from published, never accepted from the client.
- UI: form (bilingual names/tagline, colours, font, locale, support contact, emergency notice, feature toggles), live preview, contrast report,
  version history with rollback. Tests: integration (Review Focus 1–2, contrast block, feature override), E2E publish → patient site shows new name.

### Task 3: F01 domain verification
**Files:** `infra/db/migrations/0009_domain_verification.sql`, `apps/api/src/domains/admin/domains.controller.ts`, `apps/api/src/domains/tenants/dns-verifier.ts`.
- `POST /admin/domains {hostname}` → pending row, random token (only SHA-256 stored), returns TXT record `_hl-verify.<host>` value once.
- `POST /admin/domains/:id/verify` → resolver (injected; Node `dns.promises.resolveTxt` in runtime) must return the token → `verified`.
  TLS readiness stays a platform operation (`tls_verified_at`), documented in the runbook. Global hostname uniqueness via definer
  function returning generic `CONFLICT`. Tests use a fake resolver; no real DNS in tests.

### Task 4: Provider onboarding
**Files:** migration `0010_provider_onboarding.sql` (if grants needed), `apps/api/src/domains/admin/providers.controller.ts`, admin-web `/providers`.
- `POST /admin/providers {userId, displayName{ar,en}, specialty{ar,en}}` → pending clinician linked to a member holding an active `provider` role.
- `POST /admin/providers/:id/credentials {type, number, authority, expiresOn}` → pending credential.
- `POST /admin/providers/:id/approve` → only when ≥1 verified, unexpired credential; otherwise `INVALID_TRANSITION`. Audited.
- Tests: integration (role required, cross-tenant 404, approval gate), E2E admin onboards a synthetic clinician.

### Task 5: F09 notification preferences
**Files:** migration `0011_notification_preferences.sql`, notifications domain, patient-web `/profile` section.
- Table `notification_preferences(tenant_id, user_id, email, sms, reminders)`; in-app always on (transactional record).
- Outbox handler: channel off → `suppressed` with reason `preference_off`; vendor missing → `integration_disabled` (unchanged).
- Tests: integration (preference respected, own row only), E2E toggle in profile (AR/EN).

### Task 6: F10 data-subject requests and retention
**Files:** migration `0012_privacy_requests.sql`, `apps/api/src/domains/patients/privacy.controller.ts`, admin-web `/privacy-requests`, worker retention job.
- Patient: `GET /patients/me/export` (own profile, consents, bookings, released encounter summaries, notifications; no-store, audited);
  `POST /patients/me/erasure-requests` → `received` request (one open at a time).
- Admin: list/acknowledge/close requests (no clinical content). Erasure execution is a documented manual step pending counsel
  (clinical record retention exceptions); no automatic deletion of clinical data.
- Retention job (worker role): purge expired sessions, idempotency keys > 24 h, delivered notifications > 180 days (proposed, counsel to confirm).
- Tests: integration (Review Focus 4, retention boundaries), E2E export download.

### Task 7: R-08 tamper-evident audit chain
**Files:** migration `0013_audit_hash_chain.sql`, `apps/api/src/domains/audit/verify.ts`, `pnpm audit:verify` script.
- BEFORE INSERT trigger (definer) computes `hash = sha256(prev_hash || canonical(row))` under a transaction advisory lock; `prev_hash` stored.
- `app.verify_audit_chain()` (auditor/migrator) returns first broken id or null. Test: tamper with triggers disabled as owner → detected.

### Task 8: Docs and evidence
STATUS, requirements, risks (R-08, R-14 closed if evidenced), runbooks (domain onboarding, privacy requests), test evidence file.
