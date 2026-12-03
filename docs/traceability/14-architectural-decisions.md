# 14 — Architectural decisions taken during this mission

Small, reversible engineering decisions. None changes the stack, tenancy model or clinical rules; existing ADRs 0001–0011 remain
authoritative. ADR-0009 (legacy parity read-only) governs this mission.

| # | Decision | Reason | Alternatives rejected | Reversible? |
|---|---|---|---|---|
| D-M1 | Retry the tenant transaction **once** on PostgreSQL `40P01` (deadlock) for booking writes; map `40P01`/`40001` to `CONFLICT` | Two overlapping writes can deadlock inside the exclusion-constraint check; the client must see a conflict, never 500 | Serializable isolation (larger blast radius); advisory locks per provider and patient (lock ordering across two keys still needed) | Yes (`apps/api/src/shared/retry.ts`) |
| D-M2 | Availability concurrency token = first 32 hex chars of SHA-256 over the provider's current rules; PUT requires `expectedVersion` and locks the provider row | No version column exists on rules; a content hash detects any change without a migration | New version column (migration, more churn) | Yes |
| D-M3 | Working-hours form is read-only when a weekday has more than one period or a rule has validity dates | The simple form cannot represent them; saving would destroy data | Extend the form now (scope creep) | Yes |
| D-M4 | `translate()` returns the key for unknown messages instead of throwing | A throw inside error handling hid every error message (DEF-I18N-01) | Throw in dev only (inconsistent behaviour between environments) | Yes |
| D-M5 | Marking a notification read is **not** audited | Read state is non-clinical UI state; auditing it adds volume without accountability value | Audit every read | Yes — revisit if counsel requires |
| D-M6 | Contention regression test runs in its own file with a fresh API instance | The per-patient booking limiter (30/min) is per process; sharing an instance with other booking tests made results order-dependent | Raising limits in tests (weakens production parity) | Yes |
