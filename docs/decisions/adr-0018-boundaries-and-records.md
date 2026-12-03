# ADR-0018 — Service boundaries, package boundaries and the decision records

Status: **proposed** (engineering, 2026-12-02, architecture revision) · Related: ADR-0006, ADR-0008, ADR-0012, the decision log ·
Findings: D-12, W-9, W-10, W-11, W-14

## Context
ADR-0008 says a domain can be extracted by swapping its `index.ts` for a client. Imports respect that (lint rule), but SQL does not:
booking transitions live in three domains, the admin domain writes catalog tables, and the patients domain reads bookings, encounters and
notifications. ADR-0006 describes three BFF entry points; `@hl/web-bff` now has 14 and contains domain UI. The decision log has duplicate
and superseded entries that are not marked.

## Decision
Applied in batch 1:
1. **`server-only` on the BFF signing code (W-11).** `internal-auth.ts` and `proxy.ts` now import `server-only`; a scan test requires it of
   every BFF module that holds `INTERNAL_PROXY_SECRET` or calls `createHmac`.
2. **Decision-log status table (W-9).** A "status as of 2026-12-02" table in the decision log marks what each stale or duplicated entry now
   means and what superseded it (D-02, D-03, D-10, D-11, D-13…D-15, D-32, D-38), instead of rewriting history.

Applied 2026-12-02 (group 1):
3. **Table ownership (D-12) — applied.** `apps/api/src/table-ownership.test.ts` maps every table to one owning domain (seen failing on the
   three cross-domain writes); provider check-in/no-show now go through `scheduling.recordBookingTransition`, admin privacy handling
   through `patients.acknowledgePrivacyRequest`/`closePrivacyRequest`. Catalogue tables stay with `admin` for now (recorded, not moved).
   Original proposal: Route booking transitions and catalog writes through the owning domain's exported functions; a test that maps
   each table to its owning domain by scanning SQL strings.
4. **Package boundaries (W-11) — documentation applied** (ADR-0006 and ADR-0008 amendments, 2026-12-02); moving domain UI out of
   `@hl/web-bff` is still proposed. Original proposal: Amend ADR-0006/0008 to the current shape (15 API domains including `encounters` and `release`; `@hl/web-bff`
   exports) and move domain UI (`PatientSearch`, frames) to `@hl/ui` or a web-UI package.

Held for Mohamed (owner wording or authority):
5. **Decision wording (W-10).** D-23 says "basis: signup consent" while its own constraint says no consent purpose covers staff search —
   propose "lawful basis to be set by counsel". D-24 says acceptance "applies the push release" while D-43 leaves (b) open. D-18 routes
   field decisions through release acceptance, which (as built, D-41) cannot carry them.
6. **Greenfield rule (W-14).** ADR-0012 and the release scope measure legacy parity, which CLAUDE.md §1 says is not a launch requirement and
   forbids inspecting. Record the authorisation for the parity mission, or restate those rows as greenfield requirements.

## Alternatives considered
- Per-domain database schemas or roles to enforce (3) in PostgreSQL: strongest, but a structural change; revisit if a domain is extracted.
