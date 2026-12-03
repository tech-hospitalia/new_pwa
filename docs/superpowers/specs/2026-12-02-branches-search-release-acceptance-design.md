# Branches, patient search and clinical-owner release acceptance — design

Status: **design, 2026-12-02** — decisions D-22, D-23, D-24 (advisor, delegated by Mohamed). Not built yet. Every task below starts with a test seen
failing (D-07). Synthetic data only; no merge or deploy.

## 1. Branch/clinic model (D-22)

**Why now:** the admin reference (branch picker) and the patient home "branch pill" were left out because no branch entity existed.

**Data (migration `0013_branches.sql`, FORCE RLS like every tenant table) — as built in slice 1:**
- `app.branches(id, tenant_id, code, name_ar, name_en, address_ar, address_en, phone, is_default, status 'active'|'inactive', version,
  created_at, updated_at)`; `UNIQUE (tenant_id, code)`, `UNIQUE (tenant_id, id)`; one default per tenant; the default stays active.
- A clinician's branches are the branches of their working periods (decision D-28) — no separate clinician–branch table.
- `availability_rules.branch_id` and `bookings.branch_id` (composite FKs, `NOT NULL`); writers that name no branch get the default (trigger).
  The existing same-day overlap check means a clinician cannot be at two branches at once.
- Backfill/seed: deterministic default-branch id per tenant (D-29); tenant A also has a synthetic "North branch" where Dr. Sara works.
- A service is offered at a branch when a clinician who provides it works there (no extra table).

**API:** `GET /api/v1/branches` (public catalog, active only); `?branchId=` filter on services and availability; booking stores the branch from the
chosen slot (never from the client); admin `GET/POST/PUT /api/v1/admin/branches` (versioned, audited, deactivate instead of delete);
working hours gain a branch per period (`branchId` per rule).

**UI:** patient branch choice (home pill + services/booking filter, remembered per viewer); admin Branches page in the Operations group;
working-hours form per branch.

**Tests:** RLS isolation (tenant B cannot see/use A's branches); booking carries the slot's branch; availability per branch; inactive branch
hidden and not bookable; admin CRUD with stale-version rejection; migration backfill keeps every existing booking reachable.

## 2. Patient search for HCPs and admins (D-23)

- `GET /api/v1/admin/patients/search?q=` — admin surface, role `tenant_admin`: names across the tenant.
- `GET /api/v1/provider/patients/search?q=` — provider surface, role `provider`: only patients with a booking assigned to this clinician
  (care relationship; CLAUDE.md §4).
- Other roles (scheduler, billing, auditor, patient), other surfaces and other tenants: denied with the usual non-enumerating error.
- Query: trimmed, 2–60 characters, matched on given/family name (case-insensitive, Arabic and Latin); max 20 results, cursor paging.
- Result: opaque patient id, given name, family name only — no contact details, dates of birth, bookings or clinical data.
- Every search is audited (`patient.search`, result count; never the query text) and rate-limited per user.
- Basis: signup consent. The versioned privacy notice must say that clinic staff can find a patient by name (counsel review, already a blocker).

**Tests:** admin finds by partial name in Arabic and English; clinician sees only assigned patients; unrelated clinician gets nothing; other roles
403; tenant B never sees tenant A; no fields beyond the three; audit row without the query; short query rejected; rate limit.

## 3. Clinical-owner release acceptance (D-24, R-25)

**Mechanism as decided:** the clinical owner accepts a release on their licence screen in the admin panel; the acceptance is the clinical sign-off
gate for that release.

- Who: a member with role `clinical_supervisor` whose provider profile holds a **verified, in-date** licence credential. The admin panel gains a
  "Licence and release" screen visible to that role only (tenant admins cannot accept).
- What is accepted: the release identifier the deployment pipeline publishes (build commit and version), its summary and the open blockers list.
- Record: `app.release_acceptances(id, tenant_id, release_id, accepted_by, credential_id, licence_reference, accepted_at, statement_version)` —
  append-only (no UPDATE/DELETE grants, trigger guard), audited, step-up re-authentication before accepting.
- Gate: `pnpm release:gate <release-id>` reads the acceptances with the migrator role and exits non-zero unless every active pilot tenant (pooled)
  or the dedicated tenant has accepted that release. The future deploy job runs it before promoting. The application never deploys itself, and
  promotion still needs Mohamed's go-live authorisation (CLAUDE.md §10 phase 6). The other release blockers (D-09) are unchanged.

**Open interpretation (asked of Mohamed):** "that acceptance applies the push release" could mean (a) the deployment pipeline may promote the
release, or (b) users' installed app (PWA) is offered the new version only after acceptance. The record supports both; (a) is built first.

**Tests:** only a clinical supervisor with a verified, in-date licence can accept; tenant admin and others denied; expired or unverified licence
denied; the record cannot be changed or deleted; audit row; the gate script fails without acceptance and passes after it; cross-tenant isolation.

## Build order
1. CIDR trusted proxies (done, D-17). 2. Branch model (data → API → UI). 3. Patient search. 4. Release acceptance and gate script.
Each step: failing tests first, then code, full gates, evidence, CI on all engines.
