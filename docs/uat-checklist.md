# UAT checklist (clinical and business)

Status: **not started.** No UAT session has been held; all Result/Date cells are blank. Execute in a synthetic environment only
(local stack per `docs/onboarding.md`, seeded tenants `hospitalia` EG and `saudi-demo` SA). Testers are clinical/business owners, not engineers.
Automated test status lives in `docs/requirements.md`; UAT does not replace it, and automated passes do not count as UAT.

How to run:
- Run every step twice: once in **Arabic (RTL)** and once in **English (LTR)**. Record language in the Result cell, e.g. `AR pass / EN fail`.
- Repeat key patient steps on a phone-width viewport (320–375 px) and with keyboard only (AT13).
- Result values: pass / fail / blocked / not-applicable. Note defects with a reference, never with real patient data.
- **BLOCKED** rows (telemedicine, F07) cannot be executed until the Stream sandbox is approved and integrated (ADR-0005). Do not mark them pass.

Synthetic accounts: `syn-patient-a`, `syn-patient-a2`, `syn-provider-a`, `syn-admin-a` (Hospitalia Demo); `syn-patient-b`, `syn-admin-b` (Saudi demo).
No scheduler account is seeded: grant `scheduler` to a synthetic user via the admin Roles page first (step A-6).

## Patient (patient host, e.g. http://hospitalia.localhost:3000)
| # | Step | Expected result | AT / F ref | Tester | Result | Date |
|---|---|---|---|---|---|---|
| P-1 | Open each tenant's patient host | Only that tenant's name, colors, legal copy and catalog appear; no other tenant's content | AT01, F01 | | | |
| P-2 | Open an unknown or unverified host (e.g. `pending.hospitalia.localhost`) | Generic not-found page; no tenant named | AT01, F01 | | | |
| P-3 | Switch language AR ↔ EN | Whole UI changes direction and language; no mixed or mirrored text; dates/prices localized (EGP / SAR, tenant timezone) | AT13 | | | |
| P-4 | Sign in as `syn-patient-a`; complete minimum profile | Tenant-branded sign-in; profile saved; required clinical/legal consent shown separately from optional marketing | F02 | | | |
| P-5 | Decline optional marketing consent; accept required consent | Booking still possible; marketing preference recorded; consent wording/version is the approved one | F02, F10 | | | |
| P-6 | Browse Services; filter by modality/category/availability/price | Only enabled services; only approved, verified clinicians; preparation, eligibility and cancellation terms visible | F03, AT01 | | | |
| P-7 | Book a clinic service: choose slot and provider, review price and policy, confirm | Hold shown with expiry; price, taxes and cancellation terms clear before confirm; confirmation shown; no payment step (payments disabled) | F04 | | | |
| P-8 | Leave a hold unconfirmed past its expiry, then try to confirm | Hold expired message; slot released; nothing booked | F04 | | | |
| P-9 | Try to start a second hold while one is open | Clear message that only one hold is allowed (owner decision ADR-0007) | F04 | | | |
| P-10 | Two testers try to book the same slot at the same moment | Exactly one confirmed; the other sees a clear "slot no longer available" message | AT03, F04 | | | |
| P-11 | My appointments: view upcoming/past, statuses, reschedule and cancel within policy | Correct statuses and times; cancellation outside policy window refused with explanation | F04, F05 | | | |
| P-12 | Check in-app inbox after confirm/reschedule/cancel | Localized generic messages; no clinical details in previews; no email/SMS sent (vendor not approved) | F09 | | | |
| P-13 | Help, Privacy, Terms pages | Tenant support contact and legal notices present in both languages (content still needs counsel approval) | F01, F10 | | | |
| P-14 | Sign out; sign in as `syn-patient-a2` on same browser | No previous user's name, appointments or cached pages visible | AT15 | | | |
| P-15 | While signed in to tenant A, edit URLs/IDs to reach tenant B resources | Not-found responses; no data or metadata from tenant B | AT02 | | | |
| P-16 | Complete booking keyboard-only at 320 px in Arabic | All controls reachable and visible; focus visible; errors announced in an error summary | AT13 | | | |
| P-17 | **BLOCKED** — Join eligible video appointment: consent, device check, waiting room | Lobby, consent distinct from recording, camera/mic off by default, emergency guidance shown | AT04, AT06, AT13, F07 | | | |
| P-18 | **BLOCKED** — Lose network during call; reconnect | Recovery or safe fallback; encounter not marked complete | AT08, F07 | | | |
| P-19 | **BLOCKED** — After clinician ends call, try to rejoin | Call closed to access | AT14, F07 | | | |

## Provider (provider host, e.g. http://provider.hospitalia.localhost:3001)
| # | Step | Expected result | AT / F ref | Tester | Result | Date |
|---|---|---|---|---|---|---|
| V-1 | Sign in as `syn-provider-a` | Provider workspace only; patient-host session does not carry over | AT15, F06 | | | |
| V-2 | View assigned schedule/queue | Only own assigned appointments, in tenant timezone; no other providers' patients | F06, AT02 | | | |
| V-3 | Check a patient in within the check-in window; mark a no-show | Status changes and appears on patient dashboard; actions outside allowed states refused | F06, F04 | | | |
| V-4 | Review clinician credentials shown to patients | Matches approved credential; unverified credentials not shown publicly | F03, F06 | | | |
| V-5 | **Not yet built** — encounter draft, sign, addendum | Signed note immutable; addendum attributed (Phase 3) | AT12, F06 | | | |
| V-6 | **BLOCKED** — Admit waiting patient, conduct call, end call | Only assigned clinician can admit/end; recording/transcription/broadcast unavailable; encounter stays unsigned until signed | AT04–AT07, AT09, AT14, F07 | | | |

## Scheduler (role granted in step A-6)
| # | Step | Expected result | AT / F ref | Tester | Result | Date |
|---|---|---|---|---|---|---|
| S-1 | Sign in with the user granted `scheduler` | Operational booking views only; no clinical content; no role management | F08, F10 | | | |
| S-2 | View bookings list and statuses | Operational details only for this tenant | F08, AT02 | | | |
| S-3 | **Not yet built** — book on behalf of a patient | Deferred (`docs/STATUS.md`) | F04, F08 | | | |

## Tenant admin (admin host, e.g. http://admin.hospitalia.localhost:3002)
| # | Step | Expected result | AT / F ref | Tester | Result | Date |
|---|---|---|---|---|---|---|
| A-1 | Sign in as `syn-admin-a`; open dashboard | Tenant metrics for this tenant only | F08, AT02 | | | |
| A-2 | Services: create/edit a service, price and modality | Bilingual names required; price in tenant currency; disabled modalities not offered to patients | F08, F03 | | | |
| A-3 | Providers: verify a credential | Only verified credentials make a clinician bookable; change audited | F08, F03 | | | |
| A-4 | Availability: set hours for a provider | Slots appear for patients in tenant timezone; no overlapping bookings possible | F08, F04 | | | |
| A-5 | Bookings: view list | Patient names with service names visible (owner decision ADR-0007, R-21); no clinical notes | F08 | | | |
| A-6 | Roles: grant then revoke `scheduler` for a member | Change takes effect; cannot change own roles; only provider, scheduler and billing are grantable (not clinical_supervisor, auditor or tenant_admin) | F08, F10 | | | |
| A-7 | Sign in as `syn-admin-b` and repeat A-1/A-5 | Only Saudi demo data; no Hospitalia data | AT02 | | | |
| A-8 | **Not yet built** — branding preview/publish/rollback, domain verification, tenant suspension UI | Deferred to Phase 4 | F01 | | | |
| A-9 | **Not yet built** — audit/access history view, data-subject request handling | Deferred | F10 | | | |

## Sign-off
| Role | Name | Decision (approve / reject / conditional) | Conditions | Date |
|---|---|---|---|---|
| Clinical owner | | | | |
| Product owner | | | | |
| Tenant business representative | | | | |
