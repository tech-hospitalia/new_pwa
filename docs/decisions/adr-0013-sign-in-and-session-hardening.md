# ADR-0013 — Sign-in and session hardening

Status: **proposed** (engineering, 2026-12-02, architecture revision) · Related: ADR-0003, D-39, threat model T8, risks R-11, R-23 ·
Findings: E-1, E-8, E-10, E-15 (review of 2026-12-02)

## Context
The architecture review checked the OIDC flow and session lifecycle against ADR-0003 and the threat model. Three gaps matter before a pilot:
the sign-in `state` was tied to the tenant but not to the browser (T8 claimed otherwise), step-up (D-39) trusts the IdP to honour
`prompt=login` without checking it, and sign-out told the browser to clear cookies for the whole registrable domain.

## Decision
1. **Bind the sign-in to the browser (E-1) — applied in batch 1.** `/auth/login` stores the `state` in a 10-minute host-only cookie
   (`__Host-hl_oidc` in production; HttpOnly, Secure, SameSite=Lax). The callback compares it with the query `state` in constant time
   **before** consuming the pending sign-in, so a forged callback is refused (audit purpose `state_not_bound`) and cannot burn the real
   sign-in. The cookie is cleared once used. Blocks login CSRF (RFC 6749 §10.12): a victim can no longer be signed in to an attacker's
   account. Two sign-ins started in two tabs: the later one wins (the earlier tab must sign in again).
2. **Sign-out clears only this host (E-10) — applied in batch 1.** `Clear-Site-Data` sends `"cache", "storage"` only. `"cookies"` clears
   cookies for the registrable domain, i.e. a hospital's own sibling hosts on a custom domain and this tenant's provider/admin hosts. The
   session cookie is still cleared explicitly.
3. **Verify re-authentication, not just session age (E-8) — `auth_time` part applied 2026-12-02 (D-48); MFA and missing-`auth_time` refusal held for the IdP choice.** Send `max_age=0` and reject
   callbacks whose ID token `auth_time` is older than ~2 minutes; once the production IdP is chosen, require an MFA `acr`/`amr` on the
   provider and admin surfaces (R-11). The `auth_time` check alone is small and safe, but the dev IdP's claims must be confirmed first, and the
   MFA policy is an IdP decision.
4. **Session lifecycle (E-15) — applied 2026-12-02 (D-50, advisor decision):** limits per surface (patient 30 min / 12 h; clinician
   15 min / 8 h after the advisor's amendment of 2026-12-02 21:22; admin and supervisor 15 min / 8 h) in `@hl/domain` `SESSION_LIMITS`; each new sign-in retires the session the browser
   presented (definer `app.retire_presented_session`, migration 0019); clinician/admin sites warn 2 minutes ahead with "Stay signed in".
   Back-channel logout stays with the IdP choice (D-52). Original text: Agree the idle (30 min) and absolute (12 h) limits, which are still "proposed" in
   ADR-0003, possibly shorter for workforce surfaces; revoke the previous session when a new sign-in arrives with the old cookie; plan IdP
   back-channel logout with V-02.

## Alternatives considered
- E-1: store a hash of a separate random binder in `auth_requests` (needs a new column; no stronger than the cookie holding the `state`,
  which is already single-use and short-lived). Rejected for now: no schema change needed.
- E-10: keep `"cookies"` and accept the cross-host effect. Rejected: on a hospital's custom domain it would sign staff out of unrelated
  hospital systems.

## Consequences
Threat-model T8 now states the browser binding. Sign-in in one tab started from another tab's link fails safely with "sign in again".

## Evidence
`tests/integration/architecture-revision.test.ts` (E-1: no cookie / wrong cookie refused and the sign-in stays unconsumed / matching cookie
consumed; E-10 header), and the E2E sign-in tests on all engines (real sign-in still works with the cookie).
