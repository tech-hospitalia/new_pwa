# 05 — Business-logic comparison (legacy → target)

Legacy evidence: `docs/traceability/02-legacy-feature-inventory.md` (static source review; legacy **backend not authorized**, so
server-side rules are UNCONFIRMED). Target evidence: code at `79b3bf2` and the tests named in the matrix (`04-…csv`).
Classification uses the matrix vocabulary. "Intentional" = a deliberate change recorded in an ADR or owner decision.

| Rule area | Legacy behaviour (client-observable) | Target behaviour | Difference | Intentional? / reference |
|---|---|---|---|---|
| Identity | 11-digit phone + password; 5-digit SMS OTP at signup; JS-readable token cookies; `FAKE_TOKEN` when anonymous | OIDC (local dev IdP), server session, HttpOnly SameSite cookie, `prompt=login`, CSRF on writes | Phone OTP factor and phone-based recovery absent until a production IdP is chosen | Yes — ADR-0003; production IdP/MFA BLOCKED (R-11) |
| Logout | Client-only; Redux state not cleared; 401 does not sign out | Server session revoked; caches/state cleared; AT15 tested | Stronger | Yes — AT15 |
| Subject identity on requests | `UserID`/`clientID`/`customerID` sent by client | Derived from session; client ids rejected (`.strict()` contracts) | Legacy pattern excluded | Yes — `docs/legacy-parity.md` |
| Catalogue | Service types (home=1/online=2) + specialities with `Fee` | Tenant-scoped services with modality, price + tax snapshot, cancellation hours, verified clinicians | Richer; home modality forced off | Yes — home services BLOCKED (GAP-04 fixed) |
| Price authority | Client sends `Fee`; promo discount display-only | Server price snapshot (minor units, currency) at hold time | Client cannot set price | Yes |
| Slot generation | Client-side 15-min grid 10:00–22:00, today from now+120 min, last 19:45; no provider choice | Server-generated from each clinician's availability rules in tenant timezone; provider choice or "any" | Different algorithm; legacy fixed grid not reproduced | Yes — per-tenant/per-clinician hours (NEW-HRS-001) |
| Conflict prevention | None client-side; server unknown | Transactional hold (10 min TTL), exclusion constraints per provider and per patient, one active hold per patient, idempotency keys, optimistic versions | New guarantees (AT03) | Yes — ADR-0007 |
| Concurrency robustness | — | Deadlock in exclusion check retried once; never 500 (fixed `79b3bf2`) | Defect found and fixed in this mission | n/a (NEW-DEF-BOOK-01) |
| Cancel / reschedule | Absent | Patient cancel/reschedule within policy; status events; reconciliation after lost responses | New | Yes (LEG-BOOK-004) |
| Condition description, images | Required free text; images previewed but never sent | Not collected at booking | Missing | Owner decision needed (clinical data minimisation) — GAP register P-08 |
| Payment | cash/online flag only; no gateway | Payments module fails closed (503); "payment not required" shown | Same practical outcome; no false payment state | Yes — AT11 fail closed |
| Promo codes | Display-only discount | None | Missing (legacy non-functional) | Deferred (approved) |
| Notifications | Server list; types 1–7 order status, 8 general; no read state; no push | Outbox-backed in-app inbox, localized templates, preferences, read state (GAP-03), email/SMS suppressed | Enhanced in-app; external channels BLOCKED | Yes |
| Rating | Stars + comment on completed requests | None | Missing | Deferred; depends on completion lifecycle (TGT-GAP-07) |
| Profile | View/edit incl. health attributes; photo upload without checks | Minimum profile create + edit names/language with versioning (GAP-02); no health attributes; no photo | Partial | Health data BLOCKED pending clinical/counsel decision |
| Medical file | Health info, history, medications, family diseases (fixed GUID writes) | Only clinician-signed, explicitly released encounter summaries | Patient-entered medical file absent | BLOCKED — clinical owner + DPIA |
| Call request | Phone callback request (signed-in and guest OTP) | `/help` static contact | Missing | Owner workflow decision needed |
| Clinician "Join us" | UI-only form (console.log) | Admin onboarding with credential verification | Replaced | Yes |
| Terms | Server HTML rendered unsanitised | Versioned consents; pages are draft placeholders | Text pending counsel | BLOCKED (TGT-GAP-09) |
| Third-party scripts | Messenger chat, Firebase Analytics on all pages | None; CSP has no third-party origins | Removed | Yes — CLAUDE.md §9 |
| PWA | CRA boilerplate manifest, no service worker | Tenant manifests, static-only SW, offline page, update prompt, no private caching | Enhanced | Yes — ADR-0010 |
| Installments (dev branch) | Major → centre → operation → months 6–24 | None | Missing | BLOCKED — owner + counsel (licensed partner) |

## Rules that could not be compared
Server-side legacy rules (ownership enforcement, pricing, status transitions, OTP expiry, rate limits) — legacy backend not
authorized. These are recorded as UNCONFIRMED and do not count as parity evidence in either direction.
