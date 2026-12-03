# ADR-0017 — Authorisation model: making the database match the decisions

Status: **proposed** (engineering, 2026-12-02, architecture revision) · Related: ADR-0002, ADR-0007, ADR-0011, D-23, D-24, D-31, D-40…D-43,
CLAUDE.md §4, §7 · Findings: D-2, D-6, D-7, D-8, D-13, D-14, D-15

## Context
Most rules are enforced twice (API and RLS). The review found places where only the API enforces a recorded rule, or where the database
grants more than any decision intends.

## Decision
Applied in batch 1:
1. **Release acceptance cites the acceptor's own valid licence — in the database (D-8).** The insert policy on `release_acceptances` now
   also requires that the credential belongs to the acceptor's own **approved** clinician profile, is a verified medical licence valid today,
   and that the snapshot reference equals the credential's reference (D-40). The API's licence query also requires an approved profile.

Held for Mohamed (data model, trust model or definition changes):
2. **Booking state machine in the database (D-2).** A `BEFORE UPDATE` trigger enforcing the transition graph (and "time or branch change
   only while confirmed"), with a test that the trigger's graph equals `BOOKING_TRANSITIONS`, and the three hand-coded transition sites routed
   through one scheduling function. Encounters, configuration versions and privacy requests already work this way; bookings, which gate
   encounters, do not.
3. **What counts as a care relationship (D-6).** Today any booking with a clinician — including an abandoned 10-minute hold — permanently
   gives that clinician the patient's name (RLS `staff_read`, clinician search). Proposed: confirmed through completed, plus no-show, within a
   window to be set by the clinical owner. Interim (safe, can ship in batch 2): limit the clinician search to those statuses.
4. **Clinical-supervisor governance (D-8).** Tenant admins cannot grant `clinical_supervisor` (`app.admin_set_role`), so a new tenant can
   never pass the release gate (D-43) except through a migration-role job. Decide who appoints the clinical owner (platform operator with an
   audited procedure is recommended). Also run the gate with a read-only role or definer function rather than the migration credentials.
5. **Scheduler and unused permissions (D-15).** `scheduler` has no API surface but RLS gives it tenant-wide reads of patients and bookings
   and update rights on bookings; five permissions are granted but never checked. Decide the scheduler's scope; add a matrix-vs-RLS parity
   test.
6. **Members list (D-7).** It listed every member, with patient names, unbounded and unaudited, sidestepping the search controls of
   D-23/D-33. **Applied in batch 2 (paging and audit):** 50 per page with an opaque keyset cursor on the established order (family name
   NULLS LAST, then user id — the roles page keeps its order); a malformed cursor is 422; one `member.list` audit event per page read with
   the count only (`results:N`, purpose `manage_roles`, no names). An optional, allowlisted `role` filter lets the clinician-onboarding
   page fetch provider members across pages (bounded at 20 pages); without it every member is listed, as before. The roles page shows
   "Show more members". **Still proposed (held, changes what admins see):** listing workforce roles only by default, with patients found
   through the audited patient search instead.
7. **Domain activation needs TLS (D-13).** CLAUDE.md §4 requires ownership **and TLS** before activation, but the resolver ignores
   `tls_verified_at`. Requiring it changes what "verified" means operationally (who records TLS?), so it is held together with ADR-0014 (7).
   Also expire pending hostname claims.
8. **Overlapping working periods (D-14).** An exclusion constraint on availability rules (D-28's rule is a Zod check only); duplicate
   periods make the booking's branch non-deterministic. Needs a data check first; batch 2.

## Alternatives considered
- (2) Keep transitions app-only with more tests: rejected by CLAUDE.md §7 ("explicit allowed transitions … in every domain").
- (3) Keep "any booking": simplest, but leaks names on abandoned holds.

## Evidence
`tests/integration/members.test.ts` (D-7: 60 synthetic members — every member once across pages in the original order, role filter and
allowlist, malformed cursor 422, one audit row per read without names) and `tests/e2e/members.spec.ts` (roles page paging) — seen failing
first; `tests/integration/architecture-revision.test.ts` (D-8: another clinician's licence refused; mismatched reference refused; true reference
accepted); `release-acceptance.test.ts` and `release-gate.test.ts` unchanged and passing.
