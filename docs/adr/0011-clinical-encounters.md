# ADR-0011 — Clinical encounters: access, signing, correction and release

Status: **accepted** (owner decisions D1, D2 — Mohamed, 2026-11-30) · **Clinical owner confirmation required before Phase 3a release**

## Decision
- **Model:** one free-text note per booking plus append-only addenda (structured fields later, with the clinical owner).
  States: `draft → signed → amended`, and `signed|amended → voided_with_reason`. `not_started` means no row exists.
- **D1 access:** only the treating clinician (the booking's assigned, approved, active provider) reads and writes the note. Tenant
  admin, scheduler, billing, the worker and other clinicians get no access, enforced by RLS and grants rather than only by the UI.
  Supervisor oversight would need a separate approved grant.
- **Correction:** signed text is immutable for every role (trigger). An erroneous note is voided with a mandatory reason. The original
  is kept and audited, and a new note may then be written for the same booking.
- **D2 release:** release to the patient is explicit. Each addendum written later needs its own explicit release. A release
  can never be withdrawn; a wrong note is voided instead, after which the patient no longer sees it.
- No automatic signing. Booking and video events never change encounter state.
- Note text never appears in logs, outbox payloads, URLs, notifications or caches.

## Consequences
Migration 0007 adds `encounters`, `encounter_addenda`, guard triggers, FORCE RLS and column grants. There is no DELETE privilege,
and the test database is reset by the owner with TRUNCATE.
