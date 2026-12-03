# Phase 2 plan — booking vertical slice (F02–F05, F08, F09)

Started 2026-11-28. Exit gate (CLAUDE.md §10): catalog, availability, holds, confirmation, dashboard, provider schedule,
tenant operations, outbox; **real DB concurrency and E2E pass**.

## Slices and acceptance checks (defined before implementation)

| Slice | Scope | Acceptance checks |
|---|---|---|
| 2.1 Schema | Migration 0002: app surfaces on domains; services, providers, credentials, provider_services, availability rules, bookings (+ status events), consents, idempotency keys, outbox, notifications. RLS on all; definer helpers. | Every new table FORCE RLS (existing catalogue test); bookings overlap rejected by exclusion constraint for provider and patient; patient sees only own bookings; provider only assigned; admin/scheduler operational read; no cross-tenant rows. |
| 2.2 Surfaces | Separate verified hosts per surface (patient / provider / admin). Admin and provider APIs only on their surface. | Admin endpoint on patient host → 404; patient session cookie never sent to admin host (host-only). |
| 2.3 Consent (F02) | Versioned, append-only consent ledger; required: privacy notice, terms, clinical processing; marketing optional and default off. | Booking refused (`CONSENT_REQUIRED`) until current versions granted; withdrawal recorded, not deleted; marketing never required. |
| 2.4 Catalog (F03) | Bilingual services; filters modality/category/text; disabled modalities (video, home) not exposed; providers only if approved with verified, unexpired credential. | Tenant A never lists tenant B services; video/home hidden while flags off; pending provider not listed or bookable. |
| 2.5 Availability + booking (F04) | Slots generated in PostgreSQL in tenant timezone; hold (10 min proposed) → confirm (payment not required while payments disabled); cancel with policy cutoff; reschedule with optimistic concurrency; idempotency keys bound to tenant+actor+operation+request hash. | **AT03**: N concurrent holds on one slot → exactly one; replay with same key returns same result; same key different body → 409; stale version → 409; expired hold frees slot; arbitrary (non-slot) start time rejected; cancel inside cutoff refused. |
| 2.6 Outbox + notifications (F09) | Transactional outbox on booking transitions; durable worker (claim with SKIP LOCKED, lease, backoff, dead-letter); in-app notifications with generic copy; email/SMS suppressed (integration disabled). | Events written atomically with booking change; reprocessing creates no duplicates; failed handler retries then dead-letters; reminder for cancelled booking skipped; no PHI in payload. |
| 2.7 Provider schedule (F06 read) | Provider sees assigned appointments; check-in and no-show transitions. | Provider cannot see other providers' bookings; cannot check in a booking not assigned. |
| 2.8 Tenant operations (F08) | Admin: metrics, services create/update, providers + credential verification, availability, bookings list (cursor), members + audited role grants via definer function. | Patient/provider denied (audited); admin cannot grant tenant_admin; grant only to existing tenant members; cross-tenant IDs → 404. |
| 2.9 Patient UI (F03–F05) | /services, /services/:id, /book/:serviceId, /appointments, /appointments/:id, consent step in profile; notifications on dashboard. | **AT13 (booking scope)**: Arabic RTL, 320px, keyboard-only booking completes; axe clean; localized dates/prices/statuses. |
| 2.10 Workforce UI | provider-web schedule; admin-web dashboard/services/providers/bookings/roles. | E2E: admin creates service → visible to patients; provider sees booking made by patient. |

## Owner decisions after delivery
- 2026-11-28: one hold per patient; reminder 10 minutes before; admins may see patient + service names (ADR-0007).

## Deliberate deferrals (recorded, not silently dropped)
- F01 branding draft/preview/publish/rollback UI and DNS/TLS domain verification workflow → Phase 4 gap closure.
- Notification preferences UI and real email/SMS vendors (not approved) → channels stored as `suppressed`.
- Home services (location/coverage rules) and payments (no approved gateway) stay disabled.
- Scheduler booking on behalf of patients → Phase 4.
