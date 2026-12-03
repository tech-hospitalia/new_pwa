# Hospitalia white-label PWA — Architecture & Design (approved by Mohamed 2026-11-30)

Status: **approved 2026-11-30** · Date: 2026-11-30 · Repository: `gitlab.com/hospitalia-group/new_pwa`
Baseline analysed: `origin/fix-and-structure` @ `a2e02ef` (CI pipeline #5 green). `main` @ `3354154`.
Nothing in this document has been implemented unless marked **[exists]**. Proposals are marked **[proposed]**; items that
depend on documentation unreachable from this environment are marked **[verify]**.

---

## 1. Intent

A **greenfield**, multi-tenant, bilingual (Arabic RTL / English LTR) patient PWA with provider and tenant-admin
workspaces, licensed to hospitals, polyclinics and home-healthcare operators in Egypt and Saudi Arabia (CLAUDE.md §1).
Hospitalia is one tenant, never hard-coded. Success = a pilot tenant can let real patients book, attend clinic (and later
video) consultations and receive released visit summaries, with no cross-tenant disclosure, no private data left on
devices, and evidence for every release gate.

### Goals (next phases)
1. Close P0 functional gaps that do not depend on blocked vendors: clinical encounters (F06/AT12), installable PWA with a
   strictly static offline contract, WCAG 2.2 AA + RTL hardening on real devices.
2. Have the GetStream video design ready so implementation can start the day prerequisites are met (F07).
3. Reach Phase 5 readiness (security, accessibility, performance, restore, clinical UAT, counsel) with measured evidence.

### Non-goals
Native apps; payments (no approved gateway); home dispatch; e-prescriptions; EHR/FHIR integration; AI features;
legacy data migration or code reuse.

### Anti-goals (would be failure even if it "works")
- Any private/clinical data persisted on a device (cache, IndexedDB, localStorage, SW cache) or in a shared cache.
- Offline-queued clinical or booking writes that replay later.
- A simulated video call, payment or clinical action presented as real.
- A tenant seeing another tenant's branding, data or existence.
- Tenant admins reading clinical notes.

---

## 2. Evidence vs assumptions

| Statement | Evidence | Status |
|---|---|---|
| Phases 0–2 merged to `main` (`3354154`) | MR !1 merged; tree `309de6d` identical to CI-tested `3c2bdc0` (pipeline #2 green) | **verified** |
| Post-merge pipeline `3130637311` failed | GitLab GraphQL: "failed due to the user not being verified", trigger `dr.mohessam`, 0 jobs | **verified — account issue, not code** |
| `fix-and-structure` (`a2e02ef`) passes CI | Pipeline #5: checks ✓ (unit 35), full-stack ✓ (integration 78, E2E 21) — read from job logs | **verified** |
| Local baseline equals CI | 2026-11-30 local run: unit 35/35, integration 78/78 | **verified** |
| No PWA artefacts in new repo | `find` for manifest/sw: 0 files | **verified** |
| Legacy project identity | Mohamed confirmed `gitlab.com/hospitalia/website` (id 24497251) is the canonical project, not `hospitalia-tech/website` (that path returns 404) | **verified (owner + API)** |
| Authorization to inspect legacy source | Mohamed's 2026-11-30 instruction: read-only static source of `hospitalia/website` only; no running, no secrets/data/config/dependencies/code reuse; overrides CLAUDE.md §1 for read-only inspection only | **authorized (scope-limited)** |
| Legacy pinned baseline | Default `master` @ `2794e85e4e1fc850da422485b89bc710dad338b0` (2021-07-31); `dev` @ `9a8278d` is 27 commits ahead (file names compared only) | **verified** |
| Legacy workflows | 24 master workflows + 2 dev-only, each with a decision: see `docs/legacy-parity.md` | **verified client-side; server behaviour unverified** |
| Legacy was a PWA | Boilerplate CRA manifest, no service worker registered | **verified: not a PWA** |
| Legacy provider/admin workflows | Not in this repo; other legacy repos not authorized | **unverified** |
| PWA installability criteria (manifest id, icons 192/512, display, start_url) | Author knowledge; web.dev unreachable (proxy 403) | **[verify]** |
| WCAG 2.2 AA success criteria | Author knowledge; w3.org unreachable | **[verify]** |
| GetStream token/call-type/webhook semantics | CLAUDE.md §8 (authored against docs on reference date); getstream.io unreachable | **[verify]** before any code |
| Performance targets (LCP ≤ 2.5 s p75 etc.) | CLAUDE.md §9 "targets, not measured SLAs" | **targets only** |

---

## 3. System context and surface boundaries

```mermaid
flowchart LR
  subgraph Devices
    P[Patient browser / installed PWA]
    C[Clinician browser]
    A[Tenant admin browser]
  end
  subgraph "Per-tenant verified hosts"
    PW["patient-web<br/>tenant.example"]
    VW["provider-web<br/>provider.tenant.example"]
    AW["admin-web<br/>admin.tenant.example"]
  end
  P --> PW
  C --> VW
  A --> AW
  PW & VW & AW -->|same-origin BFF /api/v1/*<br/>X-Forwarded-Host from trusted proxy| API[NestJS API<br/>13 domain modules]
  API -->|hl_app, RLS, tx-local tenant| PG[(PostgreSQL 16)]
  W[Outbox worker<br/>hl_worker] --> PG
  API -->|OIDC code+PKCE| IDP[IdP<br/>dev: oidc-provider<br/>prod: TBD, MFA for workforce]
  API -.->|server SDK, BLOCKED| ST[GetStream Video]
  P -.->|media via React SDK, BLOCKED| ST
  ST -.->|signed webhooks| API
  W -.->|no approved vendor| N[SMS / email / push]
```

**[exists]** Each surface is a separate verified hostname per tenant (`tenant_domains.surface`). The API serves an area only
on its own surface (`@Surface` guard + canonical-path gate), sessions are bound to **tenant and surface**, cookies are
host-only (`__Host-` in production). Rationale: a patient cookie can never reach the admin console, an admin console
is not exposed on the patient domain, and each surface can later get its own IdP policy (workforce MFA) and CSP.

| Capability | Patient host | Provider host | Admin host |
|---|---|---|---|
| Catalog, booking, own appointments, consent | ✓ | — | — |
| Assigned schedule, check-in/no-show | — | ✓ | — |
| Encounters write/sign/addendum/release **[proposed]** | read released only | ✓ (assigned only) | — (no clinical access) |
| Tenant operations, role grants (scheduler/provider/billing) | — | — | ✓ |
| Video lobby / consultation **[proposed, blocked]** | ✓ (admitted) | ✓ (assigned clinician) | — |
| PWA install + offline page **[proposed]** | ✓ | later (optional) | no |

---

## 4. API domains (modular monolith)

```mermaid
flowchart TB
  subgraph Shared["Infrastructure (any domain may import)"]
    HTTP[http/: host resolution, surface guard, sessions, CSRF, errors, log]
    DB[db/: pool, withTenant, migrations, seed]
    SH[shared/: cursor, idempotency, validation]
  end
  ID[identity] --- TEN[tenants]
  PAT[patients] --> ID
  CON[consent] --> TEN
  CAT[catalog] --> TEN
  SCH[scheduling] --> CON & TEN & NOT[notifications] & AUD[audit]
  PRV[provider] --> AUD
  ADM[admin] --> TEN & AUD
  ENC["encounters [proposed]"] --> SCH & AUD & NOT
  VID["telemedicine (video) [blocked]"] --> SCH & CON & AUD
  PAY[payments: fail-closed] 
```

**[exists]** One folder + Nest module per domain; a domain imports another only via its `index.ts` (ESLint-enforced, ADR-0008).
**[proposed]** New domains: `encounters` (Phase 3a), `video` replacing the fail-closed `telemedicine` stub (Phase 3c),
`documents` (P1, needs storage + malware scanning). Rule: a domain owns its tables; others read through its index API.

---

## 5. PostgreSQL tenancy and identity

```mermaid
flowchart LR
  subgraph Roles
    MIG[hl_migrator<br/>BYPASSRLS, owns schema<br/>migrations/seed/ops only]
    APP[hl_app<br/>NOBYPASSRLS, DML grants<br/>request path]
    WRK[hl_worker<br/>NOBYPASSRLS<br/>outbox only]
    DEF[hl_definer<br/>NOLOGIN, BYPASSRLS<br/>owns narrow SECURITY DEFINER fns]
  end
  APP -->|set_config tenant_id,user_id true| RLS{{FORCE RLS policies}}
  WRK -->|tenant context per event| RLS
  APP -->|EXECUTE| DEF
  WRK -->|EXECUTE| DEF
```

**[exists]** Every tenant table: `tenant_id NOT NULL`, ENABLE + FORCE RLS, composite `(tenant_id, id)` FKs; missing context ⇒ zero rows;
context is transaction-local (pool-reuse tested). Users are global identities (`issuer, subject`); **authorization comes only from
tenant memberships**. Definer functions (host resolution, slots, holds, role grants, outbox, notifications) pin `search_path`
and scope to `current_tenant_id()`.

**[proposed] Encounter tables (migration 0007):**

| Table | Key columns | RLS read | RLS write | Integrity |
|---|---|---|---|---|
| `encounters` | `tenant_id, booking_id (unique), patient_id, provider_id, author_user_id, status, note, version, signed_at/by, released_at/by, void_reason` | assigned provider; own patient only when released and signed/amended | assigned provider only | trigger: after sign only `signed→amended`, one-time release, version bump; text immutable |
| `encounter_addenda` | `tenant_id, encounter_id, author_user_id, body, created_at, released_at/by` | clinician: if parent visible; patient: only addenda with `released_at` (D2 explicit) | assigned provider on signed/amended parent; release once per addendum | append-only trigger; only `released_*` NULL→value once |

Tenant admin, scheduler, billing have **no** policy path to encounter content (enforced in SQL, tested as `hl_app`).

**Dedicated-tenant mode [proposed, unchanged from ADR-0002]:** same migrations on a separate database/credentials/region; chosen per
contract/jurisdiction, not per feature.

---

## 6. State machines and data flows

### 6.1 Booking **[exists]**
```mermaid
stateDiagram-v2
  [*] --> slot_held: hold (idempotent, exclusion constraint)
  slot_held --> confirmed: confirm (consent re-checked)
  slot_held --> expired: TTL 10 min
  slot_held --> cancelled
  confirmed --> checked_in: provider (window −2 h…end)
  confirmed --> cancelled: patient (policy window)
  confirmed --> no_show: provider (≥ start+15 min)
  checked_in --> in_progress
  in_progress --> service_delivered --> completed
  note right of confirmed: payment_pending skipped while payments disabled
```

### 6.2 Encounter **[proposed]**
```mermaid
stateDiagram-v2
  [*] --> not_started
  not_started --> draft: provider creates (booking checked_in+)
  draft --> draft: save (version must match)
  draft --> signed: sign (explicit confirm, audited)
  signed --> amended: addendum (attributed, append-only)
  amended --> amended: further addenda
  signed --> signed: release to patient (explicit, once)
  draft --> voided_with_reason: void (reason required)
  signed --> voided_with_reason: void erroneous note (author, reason, original retained) — owner-approved D1; clinical owner to confirm
  note right of signed: note text immutable; no auto-sign from booking or call events
```

### 6.3 Video session **[proposed, blocked]** — states per CLAUDE.md §7
`not_provisioned → ready → waiting → admitted → connecting → active ⇄ reconnecting → ended | failed | cancelled | no_show`;
terminal sessions never reopen (new authorized attempt = new call mapping).

### 6.4 Encounter release flow **[proposed]**
```mermaid
sequenceDiagram
  participant Dr as Clinician (provider host)
  participant API
  participant PG as PostgreSQL (hl_app)
  participant W as Worker (hl_worker)
  participant Pt as Patient (patient host)
  Dr->>API: PUT encounter {note, version}
  API->>PG: tenant tx: RLS(provider assigned) + version check
  Dr->>API: POST sign {version}  (after confirm dialog)
  API->>PG: status=signed, signed_by, audit encounter.sign
  Dr->>API: POST release {version}
  API->>PG: released_at, audit, outbox encounter.released (IDs only)
  W->>PG: claim → deliver_notification(generic "summary available")
  Pt->>API: GET /appointments/:id/encounter (online only, no-store)
  API->>PG: RLS returns row only if released → 404 otherwise
  Note over Dr,Pt: D2 (owner 2026-11-30): release is explicit. An addendum written after release stays hidden from the patient until the clinician releases that addendum (same flow, own audit + generic notification). A release is never withdrawn; an erroneous note is voided with reason (D1).
```

---

## 7. Safety and privacy controls

| Control | Threat | Enforced in | Test (existing ✓ / planned ◻) |
|---|---|---|---|
| Tenant from verified host only; unknown → generic 404 | spoofing, enumeration | API middleware + definer | ✓ api-isolation, surface-bypass |
| FORCE RLS + tx-local context | cross-tenant leak, pool reuse | PostgreSQL | ✓ rls-isolation |
| Surface guard + canonical paths | admin API on patient host | API guard | ✓ surface-bypass (incl. case variants) |
| Encounter RLS: assigned provider / released-to-patient only | clinical over-access, admin reading notes | PostgreSQL | ◻ encounters RLS suite |
| Signed-note immutability trigger | silent edits after signature | PostgreSQL | ◻ trigger tests as hl_app and migrator |
| Optimistic concurrency (`version`) | lost updates between tabs | API + SQL `WHERE version=` | ✓ bookings; ◻ encounters |
| Online-only writes; no SW interception of non-GET | replayed offline mutations | SW policy + UI | ◻ SW unit + E2E offline |
| Static-only SW cache allowlist | PHI persisted on device | SW policy module | ◻ unit table + E2E cache inspection |
| `Cache-Control: no-store` on API/pages | shared/back-forward cache leaks | API + Next headers | ✓ headers test |
| Sign-out: revoke session + `Clear-Site-Data` | next user sees previous data | API logout | ✓ AT15; ◻ with SW caches |
| Nonce CSP, `strict-dynamic`, no inline scripts | XSS | Next proxy | ✓ unit + E2E nonce check |
| No PHI in logs/outbox/notifications/URLs | leakage to ops/vendors | allowlist logger, opaque payloads | ✓ outbox payload test; ◻ encounter payload |
| Audit (append-only) for clinical reads/writes | unaccountable access | PostgreSQL trigger + grants | ✓ audit append-only; ◻ encounter.view/sign/release |
| Telemedicine/payments fail closed | false success | API | ✓ fail-closed tests |

Emergency boundary: every tenant shows localized "not an emergency service" guidance **[exists]**; video will repeat it in the lobby.

---

## 8. Offline, static-caching and update contract **[proposed — ADR-0010]**

```mermaid
flowchart TD
  R[Request from page] --> M{method GET and same-origin?}
  M -- no --> NET[network only<br/>never cached, never queued]
  M -- yes --> S{path in static allowlist?<br/>/_next/static/* versioned, /offline, /icons/*}
  S -- yes --> CF[cache-first, versioned cache name]
  S -- no --> NAV{navigation request?}
  NAV -- yes --> NF[network; on failure show cached generic /offline]
  NAV -- no --> NET
```

- **Cache only:** content-hashed `/_next/static/*`, tenant icons, and a generic `/offline` page rendered **outside** the signed-in shell
  (no session, CSRF token, name or appointment). **Never:** authenticated HTML, `/api/*`, bookings, encounters, sessions, tokens.
- **Writes are online-only:** the SW ignores non-GET; the UI disables write actions while `navigator.onLine` is false and on
  failure shows "not saved — reconnect and retry"; idempotency keys make a manual retry safe. No Background Sync, no IndexedDB.
- **Updates:** versioned cache name per build; new SW installs in background, waits; the app shows "Update available — reload"
  and never reloads mid-form; old caches deleted on activate.
- **Sign-out / account switch:** server revokes; `Clear-Site-Data: "cache","cookies","storage"` removes caches and SW
  registration state; the patient layout re-validates the session on every navigation (no cached authenticated HTML exists).
- **Install metadata (per tenant host):** `id` stable per tenant (e.g. `/?source=pwa` → recorded), `start_url` `/`, `scope` `/`,
  `display: standalone`, `lang`/`dir` from tenant default, `theme_color`/`background_color` from validated tokens, icons 192 and 512 PNG
  plus maskable, `apple-touch-icon` for iOS. **[verify]** exact Chrome installability criteria and iOS Safari behaviour against web.dev.
- CSP adds `worker-src 'self'` and `manifest-src 'self'` (with `strict-dynamic`, worker-src would otherwise fall back to script-src).

**Alternatives considered:** (a) app-shell caching of HTML — rejected: HTML can embed session-specific data and CSRF tokens;
(b) offline booking queue with Background Sync — rejected: conflicts with slot holds, consent re-checks and clinical safety;
(c) no service worker — viable fallback if install criteria permit, but loses the offline page and update control.

---

## 9. Bilingual and RTL design

**[exists]** ICU messages (ar/en parity test), `lang`/`dir` on `<html>`, logical CSS properties, locale digits from tenant country
(ar-EG/ar-SA), tenant-timezone dates, minor-unit money, skip link, focus-visible styles, error summaries, axe scans in E2E.
**[proposed]**
- Mixed-script fields (Latin names/codes inside Arabic UI) wrapped with `dir="auto"`/`<bdi>`; phone/emails `dir="ltr"`.
- Arabic typography: Noto Sans/Naskh Arabic stacks (self-hosted fonts later to satisfy CSP `font-src 'self'`).
- Clinical copy and translations reviewed by a clinical/language owner (R-12) before pilot.
- Validation split: **automated** (axe WCAG 2.x A/AA tags, keyboard-only Playwright flows, 320 px overflow, RTL attribute checks)
  vs **manual** (NVDA/JAWS on Windows, VoiceOver iOS/macOS, TalkBack Android in Arabic and English; 200 %/400 % zoom; reduced motion;
  high contrast). Automated passes never count as WCAG conformance. **[verify]** SC list against WCAG 2.2 (e.g. 2.4.11 Focus Not Obscured,
  2.5.8 Target Size, 3.3.7 Redundant Entry, 3.3.8 Accessible Authentication).

---

## 10. GetStream video — server-side token and consent plan **[proposed, blocked; no account access or calls now]**

```mermaid
sequenceDiagram
  participant Pt as Patient (lobby)
  participant API
  participant ST as Stream (server SDK)
  participant Dr as Clinician
  Pt->>API: POST /appointments/:id/telemedicine/prepare
  API->>API: tenant+surface session, booking state, join window (−15 min), consent version, clinician credential
  API->>ST: upsert opaque users (tenant team), create private call (telemedicine_private, attempt n) — idempotent
  Pt->>API: POST token  (rate-limited, no-store)
  API-->>Pt: {apiKey, opaqueUserId, callRef, token TTL 10–15 min}
  Note over Pt: waiting room — patient NOT a call member yet
  Dr->>API: POST admit
  API->>ST: add patient as member / grant join capability
  Pt->>ST: join existing call (no create)
  Dr->>API: POST end → ST end call; mapping closed; encounter stays unsigned
  ST-->>API: signed webhook (raw body verified, deduped) → reconcile
```

Controls: no clinical data or identifiers in Stream metadata/IDs; recording, transcription, broadcast, screen share disabled
by call type; teams per tenant in pooled mode; revocation removes membership and ends call; consent for video is separate from
recording (recording stays off). **Prerequisites (owner):** network allowance for Stream hosts, sandbox key/secret via environment
secret store, BAA/DPA and subprocessor review, counsel approval for EG/SA telehealth. **[verify]** every SDK method, capability
name, team model and webhook event name against current Stream docs before writing code (V-01). Gate: real two-user sandbox
call + AT04–AT10, AT14–AT15; mocked adapters never count.

---

## 11. Capacity, performance, operations

- **Targets (lab vs field):** lab = Lighthouse/WebPageTest on emulated mid-range Android, throttled 4G — reported as lab only.
  Field Core Web Vitals require real-user measurement; **[proposed]** first-party, privacy-preserving RUM beacon (no third-party
  analytics on patient routes) after counsel review. No field claims from lab runs.
- **Budgets [proposed]:** patient route JS ≤ 170 KB gz; LCP element server-rendered; API p95 ≤ 500 ms (internal, excl. vendors).
- **Database:** existing indexes on bookings (tenant, provider/patient, time); slot generation is per-request SQL — needs `EXPLAIN ANALYZE`
  under an agreed load model (R-17); outbox `SKIP LOCKED` allows horizontal workers.
- **Load model (owner + eng):** tenants × daily bookings × peak concurrency; k6 or similar against staging only.
- **Operations:** structured allowlist logs (no PHI) → central store; RED metrics per route; outbox depth/dead-letter alert; DB pool
  saturation alert; synthetic health checks per tenant host; backups with PITR (RPO ≤ 15 min target), quarterly restore drill (AT16);
  runbooks exist for backup/restore, release/rollback, incident; on-call ownership to be named.

---

## 12. Approaches for the next stretch (choose one)

| | A. Clinical-first, PWA in parallel **(recommended)** | B. PWA/parity-first | C. Video-first |
|---|---|---|---|
| Order | 3a encounters ∥ 3b PWA+a11y → 3c video when unblocked | PWA + legacy parity → encounters → video | Stream integration first |
| Pros | Unblocked P0 work; encounters are a prerequisite for consults (AT14); PWA files are disjoint so both proceed | Fast visible "app" feel | Highest product value once live |
| Cons | Video still waits on prerequisites | Parity shows most legacy-only workflows are deferred (home address, payment, promo, medical file), so PWA-first adds little P0 value; delays clinical gap | Blocked: no network access, no credentials, no DPA |
| Risk | Low | Medium | High (cannot be tested) |

Recommendation **A**: it advances what can be verified now and keeps video design ready without simulating it. The parity
review (§14) confirms the decision: the legacy P0-equivalent workflows (catalog, booking, status, terms) already exist in `new_pwa`.

---

## 14. Legacy parity summary **[new — evidence pinned to `hospitalia/website@2794e85`]**

Full matrix with source links: `docs/legacy-parity.md`. Totals for master L01–L24: **Keep 4, Redesign 8, Defer 10,
Exclude 1, New 1**, plus 2 dev-only items (deferred, unverified).

| Area | Decision | Architectural consequence |
|---|---|---|
| Catalog, booking status, terms | Keep | No change; already built |
| Booking with slot | Redesign | DB-enforced holds/idempotency (exists) + **lost-response reconciliation** (§15) |
| Phone-OTP auth, profile, language | Redesign | IdP owns identity; HttpOnly session; server-derived identity; logical CSS |
| Home address/map, payment, promo, medical file, attachments, rating, guest call, join-us | Defer | Each needs a precondition (coverage rules, gateway, vendor, consent/DPIA, secure documents) |
| Facebook Messenger chat | Exclude | No third-party scripts on patient routes (CSP enforces) |
| PWA | New | Legacy was not installable; §8 contract applies with no parity constraint |

## 15. Lost-response reconciliation for booking writes **[proposed — extends existing idempotency]**

Problem: the server commits a create/confirm/reschedule/cancel, but the response never reaches the device (network drop,
tab closed, app backgrounded on iOS). The client must not create a duplicate booking, emit a second outbox event, or show a
false success or failure.

- **Client:** each user intent gets one `Idempotency-Key` (UUID). It is kept **in memory only** for the life of the form; it is
  not persisted to storage, because writes are online-only. On a timeout or network error the UI shows **"Checking your
  booking…"**, never "failed".
- **Retry:** the same key + same body → the server replays the stored result (`200` with the same booking/version); a different body
  with the same key → `409 IDEMPOTENCY_MISMATCH` (this already exists, binding tenant, actor, operation and hash).
- **Reconcile without key** (page reloaded, memory lost): the client fetches `GET /api/v1/appointments?status=active` and the
  appointment detail; the UI shows the server state (held, confirmed, rescheduled time) before offering any new action.
- **Reschedule:** carries `version`; a replay after a committed reschedule returns the stored result, while a fresh request with an old
  version returns `STALE_VERSION` → the UI re-fetches and shows the current slot.
- **Invariants tested:** exactly one booking row and one status event per intent; exactly one outbox row per topic per transition;
  the reminder is not duplicated; the UI never displays "confirmed" without a server response or re-fetch showing `confirmed`.
- **Not done:** no offline queue, no background sync, no service-worker replay (ADR-0010).

## 16. Back/forward cache and history privacy **[proposed — ADR-0010 addendum]**

Risk: after sign-out, session expiry or server revocation, pressing Back (browser or installed Home Screen app, swipe-back on iOS)
restores a page that showed private data from the browser's back/forward cache, or from an HTTP cache, online or offline.

- Private pages and `/api/*` already send `Cache-Control: no-store` **[exists — verify on every private route]**.
  `no-store` affects BFCache eligibility differently by browser **[verify current Chrome and WebKit behaviour]**, so the
  design does not rely on it alone.
- Signed-in shell listens for `pageshow` with `event.persisted === true` and for `visibilitychange`; it then **hides the private content
  first**, re-checks the session via `GET /api/v1/me` (no-store), and either re-renders or replaces with the signed-out page.
  Offline: the private content stays hidden and the generic offline page is shown.
- Sign-out: server session revoked first, then client state cleared, then `location.replace` (no history entry with private
  data); `Clear-Site-Data: "cache", "storage"` on the sign-out response **[verify support per browser]**.
- Revocation (admin disables user, membership removed): next `/me` returns 401 → same hide-and-redirect path.
- **Testing limit:** Playwright cannot be trusted to reproduce real BFCache restoration on Chrome Android or iOS Safari/Home Screen
  web apps. Automated tests cover headers and the `pageshow` handler; **real-device manual checks are the release evidence** (plan 3b-10).

---

## 13. Proposed ADRs

| ADR | Decision | Options | Recommendation |
|---|---|---|---|
| 0009 | Legacy parity inspection | none / read-only parity, no code reuse / migration | Read-only parity of `hospitalia/website@2794e85` (owner-authorized 2026-11-30), decisions per matrix; no code, config, data or dependency reuse; greenfield stays |
| 0010 | Offline & caching contract | none / static-only + offline page / app-shell / offline queue | Static-only + generic offline page; online-only writes; BFCache/history privacy (§16); lost-response reconciliation (§15) |
| 0011 | Encounter model | free-text note + addenda / structured SOAP / FHIR Composition | Free-text + addenda now; structured fields later with clinical owner |
| 0012 | Video integration | Stream React SDK (CLAUDE.md §8) / iframe / custom WebRTC | Stream embedded SDK per guide; record verified call-type config |
| 0013 | Observability | none / self-hosted OpenTelemetry / third-party SaaS | Self-hosted OTel; no third-party patient-route analytics |
| 0014 | Production IdP & workforce MFA | managed OIDC vendor / self-hosted Keycloak | Decide with security + counsel; must support MFA, revocation, per-tenant branding |
| 0015 | Hosting region per jurisdiction | single region / per-jurisdiction / dedicated tenants | **D3: pilot in both Saudi Arabia and Egypt.** Proposed: one deployment per jurisdiction (same codebase, separate database, storage, keys, IdP client and later Stream app), each tenant pinned to its country's deployment; no cross-border patient data or care without counsel approval. Exact regions/providers are counsel-gated (SA PDPL + health-sector hosting rules; EG Law 151 transfer rules) **[verify with counsel]** |
