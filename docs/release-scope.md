# Release scope: what must be proven before the first pilot release

Status: **APPROVED 2026-12-02** by Mohamed's engineering advisor on his delegated authority (decision D-11; Mohamed can override). Originally proposed for advisor brief item 5. Source rows: `docs/traceability/04-requirements-traceability-matrix.csv`
(54 rows; 33 applicable legacy rows). Today: legacy parity 12/33 proven by tests, 20/54 rows blocked (`15-release-readiness.md`).

**Rule (advisor, 2026-12-02):** nothing is marked done without an automated test that was seen failing first, then passing. A retry pass is not
evidence. Manual/device checks count only with the recorded evidence the checklist asks for.

## A. Must be proven by automated tests (in scope, enabled at pilot)
| Rows | Status today |
|---|---|
| LEG-AUTH-002, LEG-AUTH-004 (automated part), LEG-I18N-001, LEG-CAT-001/002, LEG-BOOK-001, LEG-BOOK-004, LEG-NOTIF-001, LEG-NOTIF-002 (in-app), LEG-PROF-001/002, LEG-JOIN-001, LEG-PWA-001 (Chromium part) | PASS |
| NEW-WL-001…006, NEW-ROLE-001, NEW-HRS-001, NEW-AUD-001, NEW-SEC-001, NEW-DEF-I18N-01, NEW-DEF-BOOK-01 | PASS |
| NEW-ENC-001, NEW-REC-001, NEW-PWA-001, NEW-PRIV-001 (automated parts) | PASS |
| NEW-SEC-002 (R-27 per-client throttling) | test written failing-first; mechanism PASS; production hop count not set (see B) |
| QA-09 early input (7 forms), QA-11 stale profile save | PASS (failing-first, 2026-12-02) |

## B. Must be proven, blocked by an outside dependency (release blocked until done)
| Rows | Missing |
|---|---|
| LEG-AUTH-001 (phone OTP), LEG-AUTH-003 (recovery) | production IdP choice (ADR-0014) |
| LEG-TERMS-001 | approved legal text (counsel) |
| LEG-AUTH-004 BFCache, LEG-PWA-001 / NEW-PWA-001 devices, NEW-REC-001 airplane mode | real-phone pass incl. iOS Safari (R-24) |
| NEW-WL-003 | real DNS/TLS in staging |
| NEW-ENC-001 | clinical owner sign-off (R-25) |
| NEW-PRIV-001 | counsel review of retention/erasure |
| NEW-SEC-002 | production ingress hop count (`TRUSTED_INGRESS_HOPS`, decision D-02) |
| LEG-NOTIF-002 email/SMS | only if enabled: approved sandbox provider |

## C. Explicitly out of scope for the first release (disabled; fail-closed behaviour is tested)
LEG-HOME-001 and LEG-INT-001 (home visits, maps), LEG-PAY-001 (payments), NEW-VID-001 (telemedicine runtime), LEG-MED-001…005 (medical file —
clinical data needs its own design), LEG-INST-001 (installments, dev-only), LEG-BOOK-003 and LEG-PROF-003 (file uploads — P1 secure documents),
LEG-SUB-001, LEG-ART-001, LEG-INT-002/003 (deprecated third-party scripts; CSP blocks them).

## D. Owner decisions (2026-12-02, decisions D-18…D-21)
| Row | Decision |
|---|---|
| LEG-BOOK-002 condition description | **Out** of the first release — clinical information (PHI); the clinical owner decides fields and visibility through the release-acceptance flow (D-24) |
| LEG-PROMO-001 promo codes | **Out** — marketing feature; later slice |
| LEG-RATE-001 rating | **Out** — feedback feature; later slice |
| LEG-CALL-001/002 call requests | **Replaced** by the Help page and the tenant support contact; no call-back request in the first release |

## E. Added to scope (2026-12-02)
| Item | Decision | Must be proven by |
|---|---|---|
| Branch/clinic model | D-22: build it | failing-first tests: tenant-scoped branches (RLS), clinicians and services per branch, booking carries the branch, patient branch choice, admin management |
| Patient search for HCPs and admins | D-23: build it, role-restricted | failing-first tests: admin tenant-wide name search; clinician limited to assigned patients; other roles and other tenants denied; no clinical data; audited without query text |
| Clinical-owner release acceptance on the admin licence screen | D-24: the release gate (R-25) | failing-first tests: only the clinical owner with a verified licence can accept; acceptance is append-only and audited; the pipeline gate reads it; no self-deployment |
| `TRUSTED_PROXY_IPS` CIDR ranges | D-17: done | `trusted-peers.test.ts` |

Also in B: NEW-SEC-002 production setting is now known — `TRUSTED_INGRESS_HOPS=2` (CloudFront → ALB, D-16), still to be verified in AWS staging.
