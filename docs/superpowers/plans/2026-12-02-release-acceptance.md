# Clinical-owner release acceptance — implementation plan

**Goal:** a clinical supervisor with a verified, in-date licence accepts a named release on a "Licence and release" admin screen; `pnpm release:gate <release-id>` passes only when every active pilot tenant has accepted it.

**Spec:** `docs/superpowers/specs/2026-12-02-branches-search-release-acceptance-design.md` §3 (D-24). Interpretation (a) — pipeline promotion — is built first; (b) PWA update gating stays open with Mohamed.

## Global constraints
- Synthetic data only; no deploy, no merge. The gate script only reads; the application never deploys itself (CLAUDE.md §10 phase 6).
- FORCE RLS on the new table; runtime role `hl_app` gets INSERT and SELECT only; no UPDATE/DELETE grant, plus a trigger that refuses both.
- Audit every accept and every refusal; never copy licence numbers into audit rows beyond the credential id.

## Decisions to record when built (proposed)
- **Step-up = recent sign-in.** Every sign-in already forces a fresh login at the IdP (`prompt=login`), so a session created within the last 10 minutes proves a recent re-authentication. Older sessions get `STEP_UP_REQUIRED`; the screen sends the person through sign-in again and back. (A stronger check of the ID token's `auth_time` is a follow-up once the production IdP is chosen, V-02.)
- **Who:** membership role `clinical_supervisor` **and** a provider profile linked to the same user **and** a `verified` credential valid today. Tenant admins see the screen read-only and cannot accept.
- **Release id** is supplied by the pipeline (`RELEASE_ID`, format `<semver>+<short-sha>`), published to the API from configuration, never from the browser.

## Tasks (each: failing test first, then code)
1. **Data** — migration `0014_release_acceptances.sql`: table (tenant_id, release_id, accepted_by, credential_id, licence_reference snapshot, accepted_at, statement_version), `UNIQUE (tenant_id, release_id)`, composite FK to the credential, append-only trigger, RLS (read: tenant admins and clinical supervisors of the tenant; insert: clinical supervisor only). Seed: synthetic clinical supervisor in tenant A with provider profile and verified licence. Tests: insert/select per role, UPDATE/DELETE refused for every role, cross-tenant invisible.
2. **API** — `GET /api/v1/admin/release` (current release, summary, blockers, this tenant's acceptance); `POST /api/v1/admin/release/accept` `{ releaseId, statementVersion }` with CSRF and idempotency. Errors: `FORBIDDEN` (role), `LICENCE_NOT_VALID` (unverified/expired), `STEP_UP_REQUIRED`, `RELEASE_MISMATCH` (stale screen), `CONFLICT` (already accepted). Tests: each path, audit rows, tenant B isolation.
3. **Screen** — admin "Licence and release" (Configuration group, visible to clinical supervisors and tenant admins): licence status, release summary and blockers, statement text (EN/AR, versioned), accept button; read-only state for admins. E2E: accept as supervisor; admin cannot; step-up redirect; Arabic 320 px; axe.
4. **Gate** — `pnpm release:gate <release-id>` (migrator role, read-only query): exits 0 only if every active pilot tenant has an acceptance for that release; prints which tenants are missing. Tests: fails without acceptance, passes after, ignores suspended tenants.
5. **Evidence and CI** — decisions, evidence, risks (R-25), CI on all engines.
