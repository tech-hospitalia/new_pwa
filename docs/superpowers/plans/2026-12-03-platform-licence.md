# Platform licence (D-78) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the approved time-bound platform licence (D-78, D-80, D-82, D-83): the licence register with maker/checker revoke and suspend, licence-state enforcement with clinical-safety carve-outs, the HQ surface, and the clinic's read-only Platform licence card.

**Architecture:** PostgreSQL holds the register; all HQ writes go through `hl_definer` SECURITY DEFINER functions that check an active `hq_operators` row; the runtime role reads only its own tenant's effective licence through RLS. Licence state (active / notice / grace / restricted / suspended / none) is derived from the server clock and the effective version, computed next to tenant resolution and cached ~60 s. The HQ tool is a fourth surface on a Hospitalia host that never resolves to a tenant.

**Tech Stack:** existing — NestJS API, PostgreSQL 16 SQL migrations with FORCE RLS, vitest integration on `hl_test`, Next.js admin app, Playwright.

**Spec:** `docs/decisions/platform-licence-design-proposal-2026-12-03.md` (approved D-80; §3a two-person rule D-82; §2.3 defaults D-83; §8 residency and per-hospital deployments D-81).

## Global Constraints

- Offered defaults (D-83): validity **1 year**, `grace_days` **30**, `notice_days` **30**. Stored in `app.hq_settings`, copied into each licence version; never constants in code paths that enforce.
- `honoured_window_days` and caps: **no assumed value**; issuing refuses while the honoured window setting is unset; absent cap = not capped.
- Two-person rule (D-82) for `revoke_licence` and `suspend_tenant` only; `decided_by <> proposed_by` enforced in the database; effect only on approval; pending changes nothing; lapse and stale are derived/enforced at approval.
- Expiry and lapse are derived from time, never written by a job.
- Synthetic data only. No real hospital names. Licence data stays with the platform database (in-Kingdom in production, D-81 (a)).
- Every HQ action audited on the existing hash chain with licence id and version; refused attempts audited as denied.
- Error codes: `LICENCE_RESTRICTED` (403) distinct from D-24's `LICENCE_NOT_VALID`; patients see the neutral message only.

## Review Focus

1. Self-approval through a second session or a re-created operator row with the same identity → refused (compare operator id **and** identity subject).
2. Approval racing a renewal (licence version changes between proposal and approval) → `stale`, nothing applied.
3. Clock edges: exactly at `valid_until`, at `valid_until + grace_days`, and DST-free UTC math → state boundaries are half-open `[from, until)`.
4. A tenant with an issued licence whose `valid_from` is in the future and no current one → state `none` (fails closed), not active.
5. Runtime role calling `hq_*` functions or writing `platform_licences` directly → permission denied.

---

### Task L1: Licence register, HQ operators, settings and maker/checker (database)

**Files:**
- Create: `infra/db/migrations/0021_platform_licences.sql`
- Create: `tests/integration/platform-licence.test.ts`
- Modify: `apps/api/src/table-ownership.test.ts` (owner `hq` for the new tables)
- Modify: `apps/api/src/db/seed.ts` (one synthetic `hq_operators` pair: `syn-hq-maker`, `syn-hq-checker`; no licence rows by default — Task L2 decides seeding)

**Interfaces (produces):**
- Tables: `app.hq_operators(id, idp_issuer, idp_subject, role 'hq_super_admin', status 'active'|'revoked', created_at)`; `app.hq_settings(id smallint PK = 1, default_validity interval NOT NULL DEFAULT '1 year', default_grace_days int NOT NULL DEFAULT 30, default_notice_days int NOT NULL DEFAULT 30, honoured_window_days int NULL, pending_lifetime interval NULL, updated_by, updated_at)`; `app.platform_licences` per spec §1.1 (+ `notice_days`, `honoured_window_days`); `app.hq_pending_actions` per spec §3a.
- Functions (owner `hl_definer`, EXECUTE to the HQ runtime role only, **not** `hl_app`): `app.hq_issue_licence(operator uuid, tenant uuid, valid_from timestamptz, valid_until timestamptz, grace int, notice int, honoured int, scope jsonb) returns uuid`; `app.hq_propose_action(operator uuid, kind text, tenant uuid, reason text) returns uuid`; `app.hq_decide_action(operator uuid, action uuid, approve boolean, reason text) returns text` (resulting status); `app.hq_withdraw_action(operator uuid, action uuid) returns void`.
- Function for runtime (EXECUTE to `hl_app`): `app.licence_state(now timestamptz default now()) returns table(state text, licence_id uuid, version int, valid_until timestamptz, grace_until timestamptz, honoured_until timestamptz)` for the current tenant context.

- [ ] **Step 1: Write the failing tests** (`tests/integration/platform-licence.test.ts`), using the migrator client to call functions as an HQ role:
  - `issues a licence with the offered defaults` → row has `valid_until - valid_from = 1 year`, `grace_days = 30`, `notice_days = 30` when the caller passes NULLs; refuses (`honoured_window_required`) while `hq_settings.honoured_window_days` is NULL and none is passed.
  - `one effective issued licence per tenant` → a second overlapping issued window raises exclusion violation; a back-to-back renewal does not.
  - `maker proposes revoke: nothing changes` → licence still `issued`, `licence_state()` unchanged, pending row `pending`.
  - `checker approves: licence revoked in the same transaction` → status `revoked`, `revoked_by` = checker, pending `approved`.
  - `maker cannot approve own request` → error, pending still `pending`, denied audit row.
  - `approval after renewal is stale` → returns `stale`, licence untouched.
  - `lapsed request cannot be approved` (backdate `expires_at`) → returns `lapsed`.
  - `one open request per tenant and kind` → second proposal refused.
  - `suspend via maker/checker sets tenant_status = suspended; records kept`.
  - `runtime role cannot write platform_licences or call hq_* functions` → permission denied for `hl_app`.
  - `audit chain has proposed/approved with licence version`.
- [ ] **Step 2: Run** `pnpm test:integration tests/integration/platform-licence.test.ts` → FAIL (relation does not exist).
- [ ] **Step 3: Implement `0021_platform_licences.sql`** to the interfaces above (exclusion constraint on `tstzrange(valid_from, valid_until, '[)')` where `status = 'issued'`; CHECK `decided_by <> proposed_by`; partial unique `(tenant_id, kind) WHERE status = 'pending'`; RLS FORCE on `platform_licences` with a read policy for the current tenant only).
- [ ] **Step 4: Run** the file, then the full unit and integration suites → PASS (table-ownership and RLS-coverage tests included).
- [ ] **Step 5: Commit** with the D-78 log row updated in the same commit (D-61).

### Task L2: Enforcement and carve-outs (API)
Licence state at tenant resolution; `LICENCE_RESTRICTED` on new holds/bookings, sign-ups, telemedicine prepare and config publish in `restricted`; carve-outs allowed (sign-in, view, cancel, DSR export, encounter sign/addendum, confirmed appointments within `honoured_window_days`); DB guard in the hold path; caps on clinician activation and staff role grants; seed both synthetic tenants with an issued licence so existing suites stay green. Tests first per state boundary.

### Task L3: HQ surface and API
`hq` surface and host (never a tenant), separate OIDC client with MFA claim check, step-up 10 min, routes for issue/renew/settings/propose/decide/withdraw/queue, signing (Ed25519, `key_id`) of issued versions, rate limits per ADR-0015.

### Task L4: Clinic Platform licence card and HQ web UI (bilingual, RTL, e2e)

### Task L5: Per-hospital delivery of signed licences (D-81 (b)) — design revision first; not built until the delivery channel is decided.
