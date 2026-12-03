# Encounters (F06/AT12) and PWA install/offline — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> Plan approved by the owner 2026-11-30 (with `docs/superpowers/plans/2026-11-30-phases-2.5-to-6.md`); executed natively on `feature/encounters-pwa-parity` from `main@9849bcf`.

**Goal:** Clinicians write, sign and amend visit notes for their own appointments and explicitly release them to patients; the
patient web app is installable and works offline without ever storing private data.

**Architecture:** New `encounters` API domain backed by migration 0007 (RLS + immutability trigger + append-only addenda);
provider UI on the provider host, read-only released summary on the patient host. PWA via tenant-aware manifest, a service
worker generated from a unit-tested caching policy in `@hl/web-bff`, and a static offline page outside the signed-in shell.

**Tech Stack:** PostgreSQL 16 RLS, NestJS 12, Next.js 16, Zod 4, Vitest 5, Playwright 1.63.

**Spec:** `CLAUDE.md` §4 (role permissions: provider only assigned care relationships; tenant admin no automatic clinical access),
§6 (no PHI in URLs/caches; no authenticated PHI service-worker caching), §7 (Encounter states `not_started, draft, signed,
amended, voided_with_reason`; signed records immutable, attributed addenda only, patient release explicit; stale-write
rejection), §11 AT12, AT15. Owner prompt 2026-11-30 (install/offline must never persist private clinical data).

## Global Constraints
- Synthetic data only. Never simulate clinical actions: signing is a real authenticated, audited state change.
- Encounter text never in logs, outbox payloads, URLs, notification copy or caches.
- Tenant admin, scheduler, billing: no access to encounter content (RLS, not just UI).
- No auto-sign; no encounter state change from booking/video events.
- Service worker caches only: `/_next/static/*`, `/offline`, `/icon.svg`. Never `/api/*`, never HTML other than `/offline`.

## Review Focus
1. Concurrent edits of the same draft (two tabs) → second save gets `STALE_VERSION`, not a silent overwrite. (Task 2 test)
2. Provider of tenant A or a different provider of the same tenant opening the encounter URL → 404, no metadata. (Task 1/2 tests)
3. Patient requests an unreleased or draft note → 404 (no existence leak). (Task 2 test)
4. Signed note edited directly in SQL by the runtime role → rejected by trigger. (Task 1 test)
5. Offline after sign-in: cached responses contain no `/profile`, `/appointments`, `/api` entries; logout clears caches. (Task 4 E2E)

---

### Task 1: Schema 0007 — encounters, addenda, RLS, immutability
**Files:** Create `infra/db/migrations/0007_encounters.sql`; Test `tests/integration/encounters.test.ts` (DB block).
- `app.encounter_status` enum `('draft','signed','amended','voided_with_reason')` (`not_started` = no row).
- `app.encounters(id, tenant_id, booking_id UNIQUE per tenant, patient_id, provider_id, author_user_id, status, note text 1..20000,
  version, created_at, updated_at, signed_at, signed_by, released_at, released_by, void_reason)`; composite FKs to bookings/patients/providers.
- `app.encounter_addenda(id uuid, tenant_id, encounter_id, author_user_id, body text 1..5000, created_at, released_at, released_by)`; guard trigger: only a one-time release (D2).
- Void (D1): `voided_at, voided_by, void_reason` (3..500); one live note per booking (partial unique index), voided notes retained.
- Trigger `encounters_guard`: after sign only `status signed→amended`, `released_*` NULL→value once, `version`, `updated_at` may change.
- RLS: SELECT = assigned provider (`provider_id = app.current_provider_id()`) OR own patient when released and signed/amended.
  INSERT/UPDATE = assigned provider, author = current user. Addenda: SELECT if parent visible; INSERT by assigned provider on signed/amended parent.
- Grants: `hl_app` SELECT, INSERT, UPDATE(note,status,version,updated_at,signed_at,signed_by,released_at,released_by); addenda SELECT, INSERT.
- Tests: FORCE RLS present (existing catalogue test covers); admin/other provider/other tenant see 0 rows; signed note UPDATE rejected; addendum UPDATE/DELETE rejected.

### Task 2: API — `encounters` domain
**Files:** Create `apps/api/src/domains/encounters/{encounters.controller.ts,patient-encounter.controller.ts,index.ts}`; Modify
`apps/api/src/domains/index.ts`, `packages/contracts/src/index.ts`, `apps/api/src/domains/notifications/outbox.ts`, `apps/api/src/openapi.ts`.
**Interfaces (produces):**
- `GET  /api/v1/provider/appointments/:id/encounter` → `ProviderEncounterView { appointment: {id,status,startsAt,service:{name},patient:{givenName,familyName}}, encounter: Encounter|null, addenda: Addendum[] }` (audited `encounter.view`).
- `PUT  …/encounter` body `{ note, version? }` — create (no version) or update draft (version must match) → `Encounter`.
- `POST …/encounter/sign` `{ version }`; `POST …/encounter/addenda` `{ body, version }`; `POST …/encounter/release` `{ version }`;
  `POST …/encounter/addenda/:addendumId/release` `{ version }`; `POST …/encounter/void` `{ version, reason }` (D1, ADR-0011).
- `GET  /api/v1/appointments/:id/encounter` (patient) → `{ encounter: Encounter, addenda }` only when released, else 404.
- Booking must be `checked_in|in_progress|service_delivered|completed` to create/sign. Permission `encounter.write_assigned`.
- Release enqueues outbox topic `encounter.released` (template `encounter.released`, generic copy).
- Tests (integration): full lifecycle; stale version; edit after sign → `INVALID_TRANSITION`; other provider/admin/patient → 404/403;
  patient sees only after release; audit rows for view/sign/addendum/release; outbox payload has no note text.

### Task 3: UI — provider encounter editor, patient visit summary
**Files:** Create `apps/provider-web/src/app/(ws)/appointments/[id]/page.tsx`, `apps/provider-web/src/components/encounter-editor.tsx`;
Modify provider schedule page (link per item), patient appointment detail page (released summary card), `packages/i18n/src/messages.ts` (`encounter.*`, `notification.encounter.released`).
- Tests (E2E): provider checks in? (window-gated) → fixture sets booking to `checked_in` via migrator; provider drafts, signs (confirm dialog),
  adds addendum, releases; patient sees summary; axe clean; Arabic RTL.

### Task 4: PWA — manifest, service worker, offline page
**Files:** Create `packages/web-bff/src/pwa.ts` (+ `pwa.test.ts`), `packages/web-bff/src/pwa-register.tsx`;
patient-web `src/app/manifest.webmanifest/route.ts`, `src/app/sw.js/route.ts`, `src/app/icon.svg/route.ts`, `src/app/offline/page.tsx`;
Modify `packages/web-bff/src/security.ts` (`worker-src 'self'`, `manifest-src 'self'`), patient root layout (manifest link), patient `(tenant)/layout.tsx` (register).
**Interfaces:** `isCacheableRequest(url: URL, method: string, sameOrigin: boolean): boolean`; `buildManifest(t: {name,shortName,lang,dir,themeColor,backgroundColor}): object`;
`buildServiceWorker(version: string): string`.
- Tests: unit (policy allow/deny table, manifest fields, CSP directives); E2E (manifest per tenant, SW controls page, offline navigation → offline page,
  caches contain only allowed URLs after browsing signed-in pages, logout clears caches).

### Task 5: Docs and evidence
ADR-0009/0010/0011 and `docs/legacy-parity.md` (done 2026-11-30, pinned `hospitalia/website@2794e85`),
requirements/STATUS/risks updates, test evidence file.
