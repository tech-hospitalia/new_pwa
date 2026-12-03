# 03 — Target feature inventory (new white-label application)

Source: read-only audit of `apps/*` and `packages/*` at `127fd2c` (2026-12-01) plus `docs/requirements.md` (F01–F10).
API surfaces are enforced by `SurfaceGuard` (wrong host type → 404, `apps/api/src/http/surface.ts:16-24`).

## Patient web (`apps/patient-web/src/app/(tenant)`)
| Route | Function | API |
|---|---|---|
| `/` | tenant landing | — |
| `/services`, `/services/[id]` | catalog, detail with verified clinicians | GET services, services/:id |
| `/book/[serviceId]` | slot selection, hold → review → confirm; reschedule | availability, appointments (+ confirm/cancel/reschedule, idempotent) |
| `/appointments`, `/appointments/[id]` | upcoming/past, in-app inbox, detail, cancel dialog, released visit summary | appointments, notifications/me, appointments/:id/encounter |
| `/profile` | create minimum profile, consents, notification preferences, export, erasure request | patients/me, consents, notifications/preferences, patients/me/export, erasure-requests |
| `/help`, `/privacy`, `/terms`, `/offline` | static (privacy/terms are **draft placeholders pending legal review**) | — |
| PWA | manifest, `sw.js`, icons, offline page | — |

## Provider web — `/` schedule (check-in, no-show), `/appointments/[id]` encounter editor (draft/sign/release/addenda/void).
## Admin web — `/` metrics, `/branding`, `/domains`, `/services`, `/providers` (onboarding, credentials), `/bookings`, `/roles`, `/privacy-requests`.

## API domains (`apps/api/src/domains`)
identity (login/callback/logout, me), tenants (current), catalog, scheduling (appointments), encounters (provider + patient),
patients (profile create, export, erasure requests, retention job), consent, notifications (inbox, preferences, outbox),
provider (schedule, check-in, no-show), admin (metrics, services, providers, availability, bookings, members/roles, config,
domains, onboarding, privacy requests), audit, telemedicine (fail-closed 503), payments (fail-closed 503), platform (health).

## Audit findings (CONFIRMED unless marked S)
| ID | Finding | Evidence |
|---|---|---|
| TGT-GAP-01 | `PUT /admin/providers/:id/availability` has **no UI**; providers onboarded in the UI cannot become bookable without seeded hours | `admin.controller.ts:188`; no caller in `apps/*-web` |
| TGT-GAP-02 | No patient profile **edit** (only create) | `patients.controller.ts:16`; `profile/page.tsx` |
| TGT-GAP-03 | `POST /notifications/:id/read` unused; inbox shows read state but cannot mark read; UPDATE relies on RLS only (no `user_id` predicate) | `notifications.controller.ts:72-78`; `appointments/page.tsx:54-78` |
| TGT-GAP-04 | `/tenants/current` omits the `homeServices: false` override applied by `tenantRuntime` (reports true if a tenant enables it; booking still excludes home modalities) | `tenants.controller.ts:47-51` vs `tenant-runtime.ts:35-36` |
| TGT-GAP-05 | Booking-flow `release()` ignores the cancel result | `booking-flow.tsx:123` |
| TGT-GAP-06 | Service editing limited to activate/deactivate; description/preparation/modality not authorable | `admin-actions.tsx:29,49-53` |
| TGT-GAP-07 | Booking lifecycle stops at `checked_in`/`no_show` (no `in_progress`/`service_delivered`/`completed`) | `provider.controller.ts:53,59` |
| TGT-GAP-08 | Provider onboarding needs an existing signed-in user (no invite) | `provider-onboarding.tsx:68,160` |
| TGT-GAP-09 | Terms/privacy pages are placeholders while consent asks patients to accept them | `terms/page.tsx`, `privacy/page.tsx`; `consent-form.tsx:67-71` |
| TGT-GAP-10 | Admin bookings status filter not exposed; `GET /admin/tenant` unused | `admin.controller.ts:26,211-213` |
| TGT-GAP-11 (S) | Schedule actions have no busy state (double click guarded by versions) | `schedule-actions.tsx:11-26` |
Lapsed holds **are** expired by the worker (`app.expire_stale_holds_all()`, migration 0006) — not a gap.
Disabled modules fail closed: telemedicine (`packages/telemedicine/src/index.ts:42-51`), payments (`payments.controller.ts:20-26`),
home services and external notifications (`tenant-runtime.ts:33-36`).
