# 07 — Data-model mapping (legacy → target)

Legacy entities are inferred from client payloads only (backend not authorized). Target tables are in `infra/db/migrations`
(0001–0012); every tenant-owned table has `tenant_id`, composite foreign keys and FORCE RLS (ADR-0002).
**No data migration is planned or authorized** (CLAUDE.md §1); this mapping is functional, not an ETL specification.

| Legacy entity / payload (evidence) | Legacy fields | Target table(s) | Mapping notes |
|---|---|---|---|
| Account (`/accounts/create`, `RegisterForm.js`) | name, phone (11 digits), email (optional, placeholder substituted), password, fixed `UserRole` GUID | `users`, `memberships`, `sessions`, `auth_requests` | Credentials live in the IdP, not the app DB; roles are per-tenant memberships, not a global GUID |
| Profile (`/users/getprofile`, `EditAccount.js`) | names, birth date, gender, address `text$lat,lng`, photo | `patients` (names, preferred locale, version) | Birth date, gender, address, photo not modelled (minimisation; home services off) |
| Health info (`HealthyForm.js`) | blood type, height, weight, smoker, alcohol | — | Not modelled — BLOCKED (clinical owner + DPIA) |
| Medical history / medications / family diseases (`profile.js:139-193`) | free text with fixed `requestID`; diagnosis/dosage sent as timestamps | `encounters`, `encounter_addenda` (clinician-authored) | Patient-entered medical file not modelled; legacy data quality defects not carried over |
| Service type / speciality (`/Service/st`, `/Service/spec`) | ids 1–5, `location_type`, `Fee`, `Currency` | `services`, `provider_services` | Price + tax in minor units with currency; modality enum |
| Service request (`/ServiceRequest/submitrequest`) | type, speciality, date/time, condition text, images (never sent), payment method, promo, lat/lng | `bookings`, `booking_status_events`, `idempotency_keys` | Server price snapshot, state machine, versions; condition text, images, payment method, promo not modelled |
| Clinician | not in this repository | `providers`, `provider_credentials`, `availability_rules` | New |
| Notification (`/mng/usernotificationslist`) | type 1–8, text from backend | `notifications`, `notification_preferences`, `outbox_events` | Template keys localized client-side; read state; delivery status |
| Rating (`RateModal.js`) | stars, comment | — | Not modelled (deferred) |
| Call request (`/ServiceRequest/usercallrequest`) | phone | — | Not modelled (owner decision) |
| Terms (`/mng/gettermsandconditions`) | HTML | `consents` (purpose, version, decision) | Legal text pending counsel |
| Installment (`/installement/submit`, dev) | major, centre, operation, months | — | Not modelled (BLOCKED) |
| — | — | `tenants`, `tenant_domains`, `tenant_config_versions` | New: white-label |
| — | — | `audit_events` (hash chain), `privacy_requests` | New: audit and privacy |

Identifier policy: legacy used numeric/GUID ids sent from the client; target uses UUIDs, never trusted from the client for
subject identity, and composite `(tenant_id, id)` references.
