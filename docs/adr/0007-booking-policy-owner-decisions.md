# ADR-0007: Booking policy and admin visibility — owner decisions

- Status: accepted by product owner (2026-11-28)
- Context: Phase 2 shipped proposed defaults and an open privacy question (R-21).
- Decisions:
  1. **Admin visibility:** tenant administrators may see patient names together with service names in operational
     views (bookings list, members). Recorded as an explicit owner decision; R-21 closed. Revisit if a tenant offers
     sensitive service lines (e.g. mental or sexual health), where masking may be required by counsel/clinical review.
  2. **One hold per patient:** a patient may hold only one unconfirmed time slot at a time (`MAX_ACTIVE_HOLDS = 1`,
     error `HOLD_LIMIT`). Releasing or confirming the hold allows a new one.
  3. **Reminder timing:** a single reminder **10 minutes before** the appointment (`REMINDER_LEAD_MS`). No 24-hour reminder.
- Unchanged proposed defaults (owner did not change them): hold TTL 10 minutes; check-in window opens 2 hours before start.
- Consequences: because email/SMS delivery is disabled (no approved vendor), the 10-minute reminder currently reaches
  patients only in the in-app inbox; its usefulness depends on enabling an approved push/SMS channel (P1). Worker poll
  interval (5 s) is well inside the 10-minute lead.
