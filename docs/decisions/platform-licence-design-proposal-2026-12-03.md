# Platform licence and HQ onboarding tool — design proposal (D-78)

**Status:** **APPROVED by the advisor (D-80, 2026-12-03 ~03:02 EET)** — staged expiry with clinical-safety carve-outs, the separate Platform licence screen, D-24 kept separate. Defaults are HQ-configurable values the founder sets. **Two-person rule (maker + checker) for revoke and suspend: REQUIRED (advisor, D-82)** — §3a. Licence and commercial records are clinic data and stay in the Kingdom in production (founder, D-81 (a)). Not built yet.

**Requirement (founder, 2026-12-03 02:50 EET):** clinic access to the platform is controlled by a time-bound licence. The licence is generated from an HQ tool that only Hospitalia Super Admins can use.

**Clarification (founder, 02:52 EET):**
- The licence terms (validity and scope) are not fixed. They are set and changed from the HQ tool.
- The HQ tool also turns the white-label platform into a clinic's branded PWA: branding and tenant setup.

**Open founder questions:**
- (1) validity period and (2) what the licence unlocks. Answered **in principle**: both are configurable in the HQ tool.
- **Defaults APPROVED (founder, D-83, ~03:09 EET):** validity **1 year**, grace **30 days**, notice **30 days before expiry** (§2.3). Still open, set by the founder in the HQ tool: the honoured-appointment window and the caps.

## 0. Two meanings of "licence" — keep them apart

The product already uses "licence" for something else.

**The existing "Licence and release" screen** (admin panel, D-24, `apps/api/src/domains/release/release.controller.ts`):
- It checks a **clinical supervisor's professional licence**, a `provider_credentials` row (verified and in date).
- The supervisor accepts a release against that licence.
- The acceptance stores the licence reference (migration 0014).
- It concerns the clinician's authority to practise. It is not the clinic's commercial right to use the platform.

**Proposal: name the two things differently everywhere** (UI copy, API, schema, logs):

| Concept | English | Arabic | Owner |
|---|---|---|---|
| Professional licence (exists) | Professional licence | ترخيص مزاولة المهنة | clinician; verified by the tenant |
| Platform licence (new) | Platform licence | ترخيص المنصة | Hospitalia HQ |

**So the D-24 screen does not become the clinic's view of the HQ licence.** Mixing the two would let a commercial state appear to say something about clinical authority, or the other way round. The clinic-facing view is a separate read-only **"Platform licence"** card on the admin dashboard (§6). The D-24 screen can keep its name, or be renamed "Professional licence and release" for clarity.

## 1. Entities

### 1.1 `platform_licences` (new)

One row per **licence version**. A change of terms writes a new version and never edits an issued row (history is immutable, as with configuration versions in 0008).

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `tenant_id` | uuid → `tenants` | One clinic (tenant). |
| `version` | int | Increases per tenant, unique per (`tenant_id`, `version`). |
| `status` | `draft` \| `issued` \| `superseded` \| `revoked` | Stored. "Expired" is **derived** from time, never written by a job, so a missed job cannot keep a clinic open. |
| `valid_from`, `valid_until` | timestamptz (UTC) | `valid_until > valid_from`; enforced in the database. |
| `grace_days` | int, 0–60 | Configurable per licence; offered default **30** (D-83, §2.3). |
| `notice_days` | int, 0–365 | Days before `valid_until` when clinic admins are notified; offered default **30** (D-83). |
| `honoured_window_days` | int, ≥ 0, **no default** | Restricted-mode window for already-confirmed appointments; set by the founder in HQ; required to issue (D-83). |
| `scope` | jsonb, validated against a versioned schema | Holds the "what it unlocks" choices (below). |
| `scope_schema_version` | text | So old licences stay readable when the scope schema grows. |
| `issued_by`, `issued_at` | HQ user, time | Who issued it. |
| `supersedes_id` | uuid → `platform_licences` | The previous version. |
| `revoked_by`, `revoked_at`, `revoke_reason` | | Revocation is separate from expiry. |
| `signature`, `key_id` | Ed25519 over a canonical form | See §1.3. |

**At most one effective licence per tenant:** at most one `issued` row whose window covers now, enforced by an exclusion constraint on (`tenant_id`, `tstzrange(valid_from, valid_until)`) for `status = 'issued'`. This is the same technique as booking overlap (0002).

**Scope contents (proposal):**

| Key | Meaning |
|---|---|
| `features` | An allowlist that matches the existing feature flags (e.g. `telemedicine`, `home_services`). |
| `caps` | `max_active_clinicians`, `max_staff_seats`, `max_branches`. |
| `surfaces` | patient, provider, admin. |
| `branding_self_service` | Boolean: may the clinic's own tenant admin change branding after onboarding (§5). |

### 1.2 `hq_operators` (new, not tenant-scoped)

- Hospitalia staff who may use the HQ tool, with the role `hq_super_admin`.
- **Not a membership.** Memberships are tenant-scoped (ADR-0003). An HQ operator gets **no** tenant role and **no** clinical or patient access, which matches the CLAUDE.md rule for platform admins: infrastructure and aggregate data only.
- An optional second role, `hq_viewer` (read-only, e.g. finance), only if the founder wants it.

### 1.3 Why sign the licence

- In pooled mode, the API reads the licence from its own database.
- In **dedicated mode** (CLAUDE.md §3: a clinic gets its own database or deployment, possibly in another region under D-77), the clinic's deployment should not need a live connection to HQ to know whether it is licensed.
- HQ therefore signs each issued licence with a key held only by HQ. A clinic deployment verifies it with HQ's public key, and a forged or edited licence row fails verification.
- Key rotation uses `key_id`, the same pattern as the rate-limit HMAC keys (ADR-0015 §2.3).

## 2. Expiry enforcement

### 2.1 Options considered

| Option | On expiry | Problem |
|---|---|---|
| A. Hard block | Everything stops at `valid_until`. | Strands patients mid-care: confirmed appointments, unsigned notes, patients' own records. Not clinically safe. |
| B. Grace, then hard block | As A, delayed. | Same problem, later. |
| C. Grace, then read-only | After grace, no writes at all. | Clinicians cannot sign a note in progress, and patients cannot cancel. Unsafe in a different way. |
| **D. Staged, with safety carve-outs (recommended)** | Warn → grace → restricted → suspended (manual). | More states to build and test. Worth it. |

### 2.2 Recommended (D): stages, all enforced on the server

1. **Notice.** From `notice_days` before expiry (offered default 30, D-83; a reminder at T-7 is an engineering proposal), tenant admins see a banner and get an in-app notice. Nothing is restricted.
2. **Grace** (`valid_until` until `valid_until + grace_days`). Full function. A persistent banner shows to tenant admins only, never to patients.
3. **Restricted** (after grace).

   Refused:
   - new bookings, including holds;
   - new patient sign-ups on the tenant;
   - new telemedicine sessions;
   - configuration publishing.

   Still allowed:
   - patients sign in, see their appointments, cancel, and **export their own data** (DSR, F10);
   - clinicians **finish and sign encounters already started**, add addenda and see their schedule;
   - already-confirmed appointments within the next N days can go ahead. N is configurable, and its default is a clinical-owner question.
4. **Suspended.** **Only by an explicit, audited HQ action, never automatic.** It reuses the existing `tenant_status = 'suspended'` (F01: safe suspension, **no records deleted**). Even then, patient data export stays possible through the data-subject request (DSR) process.

### 2.3 How enforcement works

- **Licence state** is computed per request from the effective licence and the server clock (UTC), never from the client.
  - It is computed in the same place as tenant resolution and server-side feature flags.
  - It is cached briefly in the process (for example 60 s), so a renewal takes effect within a minute.
- **Effective features** = tenant feature flags ∧ licence `scope.features` ∧ the D-24 release gate. A feature off in any one of them is off.
  - This is enforced at the API, as feature flags already are.
  - Hidden buttons are cosmetic only (CLAUDE.md §4).
- **Defence in depth in the database.** The booking-creation function (`available_slots` / the hold path) also checks the licence state, so a missed API guard cannot create bookings on a restricted tenant.
- **Caps** (e.g. `max_active_clinicians`) are checked when the counted thing is created (activating a clinician, granting a staff role). Over-cap means the new item is refused. **Existing users are never removed.**
- **Error code:** `LICENCE_RESTRICTED` (403, new). It is distinct from the existing `LICENCE_NOT_VALID` (professional licence, D-24). Messages are bilingual; patients see a neutral "booking is unavailable at this clinic right now — please contact the clinic", never the commercial reason.
- **No licence at all:** a tenant in `provisioning` with no issued licence is not reachable on its public hosts (fails closed), as unknown or unverified domains already are.

**HQ tool defaults (founder, D-83, 2026-12-03 ~03:09 EET).** These are the values the HQ tool **offers** when a Super Admin issues or renews a licence. They are stored as HQ settings (an `hq_settings` row, changeable in HQ and audited) and copied into each licence version, which keeps its own values; they are **not** constants in code, and each licence's values stay changeable in HQ (02:52 clarification).

| Parameter | Offered default | Where it lives |
|---|---|---|
| Validity (`valid_until − valid_from`) | **1 year** | HQ setting → licence version |
| Grace (`grace_days`) | **30 days** | HQ setting → licence version |
| Notice to clinic admins (`notice_days`, before expiry) | **30 days** | HQ setting → licence version |
| Honoured-appointment window in restricted mode | **none assumed** — the founder sets it in HQ | HQ setting → licence version; **required before a licence can be issued** (the tool refuses to issue until it is set) |
| Caps (which exist, and values) | **none assumed** — the founder sets them in HQ | licence `scope.caps`; an absent cap means "not capped" |

Engineering call (to confirm): a licence cannot be issued while the honoured-appointment window is unset, so restricted mode never runs with an implicit value. Pending-request lifetime for the two-person rule (§3a) is also an HQ setting with no assumed value.

## 3. Who can generate and change licences

- **Only `hq_super_admin`, only in the HQ tool.** The HQ tool is a **fourth surface** (`hq`) on a Hospitalia-owned host, never a clinic host.
  - The existing host-based surface guard (`apps/api/src/http/surface.ts`) refuses HQ routes on any tenant host.
  - Tenant resolution never resolves the HQ host to a tenant.
- **Sign-in:** a separate OIDC client (and, if the IdP allows, a separate realm or pool) with **workforce MFA required**.
- **Step-up:** issuing, amending, revoking or suspending needs a sign-in within the last 10 minutes, as with release acceptance (D-24) and the admin unlock (ADR-0015 slice 2).
- **Database:** HQ writes go through narrow SECURITY DEFINER functions such as `hq_issue_licence(...)` and `hq_revoke_licence(...)`, owned by `hl_definer`.
  - They check that the caller is an active `hq_operators` row.
  - The runtime role cannot write `platform_licences` directly. Its only access is to read the effective licence of its own tenant through RLS.
- **Two-person rule for revoke and suspend — REQUIRED (advisor, D-82, 2026-12-03).** Revoking a licence or suspending a clinic is destructive and affects care, so it takes two different Hospitalia Super Admins: a **maker** and a **checker**. See §3a. Ordinary issuance, renewal and change of terms stay single-operator (with step-up).

## 3a. Two-person rule (maker + checker) for revoke and suspend

**Scope.** Only `revoke` (licence) and `suspend` (clinic). Issuance, renewal, change of terms, onboarding and branding are not covered. Reactivating a suspended clinic is not covered by D-82; it stays a single, audited, step-up action unless the founder or advisor decides otherwise (open point, below).

**Flow.**
1. **Maker** (an active `hq_super_admin`, step-up within 10 minutes) proposes the action with a **required reason**. This creates an `hq_pending_actions` row: `id`, `kind` (`revoke_licence` \| `suspend_tenant`), `tenant_id`, `licence_id` and `licence_version` it was proposed against, `reason`, `proposed_by`, `proposed_at`, `expires_at`, `status` (`pending` \| `approved` \| `rejected` \| `withdrawn` \| `lapsed` \| `stale`), `decided_by`, `decided_at`, `decision_reason`.
2. **Checker** (a **different** active `hq_super_admin`, own step-up) approves or rejects, with a reason for a rejection.
3. **The action takes effect only at approval**, in the same transaction that marks the request `approved`: `hq_revoke_licence` / `hq_suspend_tenant` are callable only from `hq_approve_pending_action(...)`, never directly.

**Rules enforced in the database (definer functions, constraints), not only in the UI.**
- `decided_by <> proposed_by` (CHECK), and the approve function refuses the maker. **The same person can never be both maker and checker.**
- At most **one open request per tenant and kind** (partial unique index on `status = 'pending'`).
- **Stale-write rejection:** if the licence version changed after the proposal (a renewal or change of terms), approval is refused and the request becomes `stale`; the maker proposes again against the current version. The checker always approves exactly what they saw.
- The checker must be active and not revoked at approval time; a maker whose HQ access is revoked leaves the request open for rejection only.

**What a pending (proposed, not approved) request does.** **Nothing to the clinic.** The licence stays `issued`, the tenant stays `active`, the clinic sees no change, and staged expiry continues on its own clock. HQ sees the request in a "Pending approval" queue with maker, reason, licence version and age. It ends one of four ways: **approved** (takes effect), **rejected** by a checker, **withdrawn** by the maker, or **lapsed** when `expires_at` passes (an HQ-configurable value the founder sets; no hard-coded default). Lapsing is **derived from time**, like licence expiry, so a missed job cannot leave a request open, and a lapsed request can never be approved.

**Audit (existing hash chain).** Each step is one audit event with actor, tenant, licence id and **version**, reason, purpose and result: `hq.action_proposed`, `hq.action_approved` (plus the effect event `hq.licence_revoked` / `hq.tenant_suspended` in the same transaction), `hq.action_rejected`, `hq.action_withdrawn`, `hq.action_lapsed` (recorded when first observed), and any **refused** attempt (self-approval, stale version, missing step-up) as a denied event.

**Acceptance tests (to write first).** Maker proposes → nothing changes for the clinic; a second Super Admin approves → revoked/suspended; the maker approving their own request → refused and audited; approval after a licence change → `stale`, nothing changes; a lapsed request → cannot be approved; withdraw and reject → nothing changes; a direct call to the revoke/suspend function by the runtime role → permission denied; two open requests for one tenant and kind → refused; both steps present in the audit chain with the licence version.

**Open (not decided by D-82):** the pending-request lifetime value (founder sets it in HQ); whether reactivation also needs two people; what happens if fewer than two active Super Admins exist (engineering's view: the action is then impossible by design, and an out-of-band procedure is a founder decision).

## 4. Renewal and change of terms

- **Who:** an `hq_super_admin` in the HQ tool. The clinic sees the result and does not self-renew; online payment is not in scope (payments disabled).
- **How:** "Renew / change terms" creates a **new version** with its own `valid_from`/`valid_until` and scope.
  - **Back-to-back renewal:** the new `valid_from` is the old `valid_until`. No gap, so no grace is consumed.
  - **Immediate change of terms** (e.g. more clinicians): the new version starts now. The old one becomes `superseded` at that moment.
  - **Scheduled change:** a future `valid_from`. The current version stays effective until then.
- **The old licence** is never deleted or edited. It is `superseded`, and the history chain is kept (`supersedes_id`).
- **Renewing a restricted clinic** lifts the restriction within the cache window. Renewing a suspended clinic does **not** reactivate it automatically; reactivating is a separate, audited HQ action.

## 5. Onboarding: white-label → branded PWA (HQ tool)

**What exists today:**
- tenants with `tenant_status` (`provisioning`, `active`, `suspended`);
- versioned tenant configuration with contrast-gated publish, preview and rollback (`tenant_config_versions`, `publish_config()`, migration 0008);
- domain claim with a DNS TXT record and `verify_domain()` / `revoke_domain()` (0009, `branding-admin.spec.ts`);
- the clinic's tenant admin publishes branding in the admin panel.

**Proposal: the HQ tool reuses these flows and does not duplicate them.**
1. **Create clinic.** HQ creates the tenant in `provisioning` with the minimum facts: bilingual name, country, currency, timezone, data region (D-77 / D-79).
2. **Branding.** HQ prepares the first configuration version: logo, colours, fonts, legal and support text.
   - It goes through the **same** validated-token and contrast checks, and the **same** `publish_config()`.
   - No arbitrary CSS, HTML or JS (CLAUDE.md §4).
3. **Domain.** HQ starts the claim and shows the TXT record. The clinic or its DNS owner publishes it, and `verify_domain()` verifies it exactly as now. HQ cannot mark a domain verified without the TXT proof.
4. **First tenant admin.** HQ invites the clinic's first `tenant_admin`. It does not create a shared account (CLAUDE.md §4: no shared accounts).
5. **Licence.** HQ issues the first licence (§1.1).
6. **Go live.** The tenant becomes `active` only when there is a verified domain, a published configuration and an effective licence. HQ checks all three before allowing activation.

**After onboarding:**
- **If `branding_self_service` is in scope:** the clinic's tenant admin keeps today's admin-panel branding editor.
- **If not:** branding is locked to HQ, and the admin panel shows it read-only.
- Either way, every publish is a configuration version with audit. HQ and clinic changes are attributed to their authors.

**What is new:**
- the HQ surface itself;
- HQ-side "create tenant";
- the HQ invite of the first admin;
- the activation checks.

Branding, publish and domain verification are reused.

## 6. Clinic-facing view

- A read-only **"Platform licence"** card on the tenant admin's dashboard shows:
  - the current version, `valid_from`/`valid_until`, days left and grace status;
  - the included features and caps, with current usage against caps;
  - a support contact for renewal.
- It is not shown to clinicians or patients, apart from the neutral restricted-mode message (§2.3).
- It is **separate from** the D-24 "Licence and release" screen (§0).

## 7. Audit

| Event | Audited fields |
|---|---|
| Every HQ action: create tenant, publish branding, start or verify a domain claim, invite an admin, issue, amend, revoke, suspend, reactivate; for revoke and suspend, each maker/checker step (propose, approve, reject, withdraw, lapse, refused attempts — §3a) | actor, tenant, licence id/version, purpose, result, correlation id (the existing audit hash chain, migration 0012) |
| Denials: wrong surface, no HQ role, no step-up | audited the same way, as for release acceptance |
| Licence state transitions (notice, grace, restricted) | recorded once per transition by a job, as **observations**; they are derived from time, not written as state |
| Each restricted-mode refusal | sampled, so a busy restricted tenant does not flood the log; uses the existing denial sampler |

- The licence **content** (scope, dates) is commercial, not clinical, so it may appear in audit details.
- No patient data goes into licence or audit rows.

## 8. Where licence data lives (D-77 data-residency mandate)

**The mandate:** "All clinic data and all patient data must be stored in the Kingdom."

**What licence and HQ data contains:**
- a clinic's identity and commercial terms;
- Hospitalia staff identities (`hq_operators`: names, work emails);
- signatures and audit.
- It contains **no patient data**.

**Reasoning:**
- A licence record names the clinic and its contract terms.
- "Clinic data" in the mandate is not defined. It could reasonably be read to include a clinic's commercial record with Hospitalia.
- Hospitalia staff records are Hospitalia's own data, not the clinic's.

**Recommendation:**
- In production, store **licence records and the HQ tool's database in the Kingdom**, alongside the platform.
  - That costs nothing extra.
  - It removes the interpretation risk.
- `hq_operators` and the HQ audit trail go there too, so the HQ tool has one home.
- The **HQ signing key** lives in an in-Kingdom key store.
- For now (D-79), development and staging run in AWS Bahrain with **synthetic data only** (D-67).

**Founder answer (D-81 (a), 2026-12-03 ~03:06 EET):** "clinic data" **does** include licence and commercial records. They are in scope of the mandate and are stored in the Kingdom. The recommendation above is now a requirement.

**Per-hospital local-cloud deployments (D-81 (b)).** Production is deployed **per hospital on that hospital's local cloud** (e.g. Huawei Cloud), not on one central cloud. For the licence this means (engineering proposal, not yet decided):
- The **HQ tool** is Hospitalia's own, in-Kingdom deployment. It holds the licence register, `hq_operators`, the maker/checker queue (§3a) and the signing key.
- Each **hospital deployment** holds only **its own** licence versions, as signed documents. It verifies them with the HQ **public** key, so the clinic platform never needs the private key and can keep enforcing expiry if the link to HQ is down (expiry is derived from time).
- Licences reach a hospital deployment by a narrow, authenticated, HQ-initiated delivery (or an operator import); revoke/suspend after maker + checker approval is delivered the same way. The delivery channel, and what happens if a hospital deployment cannot be reached, are open design points for the next revision.
- Branding publish and domain claim run **inside** each hospital deployment, driven by HQ through the same narrow channel.

## 9. How it fits what exists

| Existing | Relationship |
|---|---|
| ADR-0003 tenancy and memberships | The licence is tenant-scoped (RLS read of own tenant only). HQ operators are **outside** memberships and get no tenant or clinical access. |
| F01 provisioning and suspension | HQ becomes the provisioning path. Suspension reuses `tenant_status = 'suspended'` with no deletion. |
| Feature flags (server-side) | Effective = flags ∧ licence scope ∧ release gate. |
| D-24 release acceptance | **Independent gate, different meaning** (§0). A clinic needs an effective platform licence **and** an accepted release for gated features. Neither implies the other. |
| ADR-0015 limits | HQ routes get their own per-user and per-address limits; issue/revoke get a low per-operator limit. |
| D-77 / D-79 residency | §8. |

## 10. Out of scope and the next step

- **Out of scope:** payments and invoicing (disabled); self-service renewal by the clinic; licence keys typed into the app (the licence is server-side and signed, never a client secret).
- **Next step after approval:** a phased plan (schema and RLS → HQ surface and auth → enforcement stages → onboarding reuse → clinic card), test-first, with integration tests for:
  - a forged or edited licence;
  - an expired licence moving into grace and then restricted;
  - the clinical-safety carve-outs;
  - an HQ route on a tenant host;
  - a non-HQ actor;
  - cross-tenant reads.
