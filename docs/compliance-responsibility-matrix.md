# Compliance responsibility matrix (draft)

Status: **engineering draft for counsel and tenant review.** It makes **no compliance claim**: no certification, audit, DPIA, DPA,
penetration test or legal review has taken place. The platform is a synthetic demonstration and must not be used for real care
(`README.md`, CLAUDE.md §9). Egypt (Law 151/2020 and implementing rules) and Saudi Arabia (PDPL and implementing/transfer regulations,
health-sector and telehealth rules) **require qualified counsel review**; this document does not interpret them.

Control types: **Law** = obligation arising from legislation (scope/content to be determined by counsel) · **Contract** = allocated
between platform vendor, tenant and subprocessors by agreement (none drafted in this repository) · **Engineering** = technical control
in this codebase or its infrastructure.

Responsible party: **Platform vendor** (builds/operates the software) · **Tenant** (hospital/clinic, likely controller for its patients — to be confirmed by counsel) ·
**Joint** · **Counsel** (qualified legal review).

Status values: **implemented-in-code** (exists and has automated tests; not independently assessed) · **planned** · **requires qualified review**.

| Control area | Type | Responsible | Status | Evidence / reference |
|---|---|---|---|---|
| Hosting and data region | Law + Contract + Engineering | Joint (vendor hosts; tenant selects region; counsel confirms localisation/transfer rules) | planned — no hosting exists; `tenants.data_region` is recorded per tenant but not enforced by infrastructure | `docs/architecture.md` §6; CLAUDE.md §3 |
| Cross-border transfers | Law + Contract | Counsel, then Joint | requires qualified review | `docs/risks.md` R-07, V-03 |
| Encryption in transit | Engineering | Platform vendor | partial: API rejects non-HTTPS forwarded proto when `NODE_ENV=production`; `__Host-`/Secure cookies in production; helmet headers. TLS termination and certificates planned | `apps/api/src/create-app.ts`, `apps/api/src/http/middleware.ts`, ADR-0003 |
| Encryption at rest and key rotation | Engineering + Contract | Platform vendor | planned — no managed database, storage or KMS provisioned | CLAUDE.md §3, §9 |
| Tenant isolation / access control (RLS) | Engineering | Platform vendor | implemented-in-code: FORCE RLS on all tenant tables, transaction-local context, `hl_app` NOBYPASSRLS, verified-host tenant resolution, sessions bound to tenant + surface, deny-by-default role matrix | ADR-0002, `tests/integration/rls-isolation.test.ts`, `api-isolation.test.ts`, `surface-bypass.test.ts` |
| Workforce identity, MFA, revocation | Engineering + Contract | Joint (vendor integrates IdP; tenant manages its workforce accounts) | planned — dev IdP only, no MFA; production IdP not selected (release blocker R-11) | ADR-0003, R-05, R-11, V-02 |
| Role assignment and least privilege | Engineering + Tenant process | Joint | implemented-in-code (admin can grant provider/scheduler/billing only; audited); tenant joiner/leaver process not defined | migration `0005_review_hardening.sql`, `docs/risks.md` R-21 |
| Audit logging | Engineering | Platform vendor (tenant reviews) | partial: append-only `audit_events` (actor, resource, purpose, result, correlation, no clinical content); tamper-evident hash chain and separate restricted storage planned | migration `0001_foundation.sql`, R-08 |
| Consent | Law + Engineering | Joint (tenant owns consent text and lawful basis; vendor provides versioned ledger) | implemented-in-code: append-only versioned consent ledger, required vs optional marketing separated; consent texts and lawful-basis register require qualified review | `consents` table, F02 in `docs/requirements.md` |
| Lawful basis / purpose register, privacy notices | Law | Tenant + Counsel | requires qualified review — notice pages exist but content is not approved | patient `/privacy`, `/terms` |
| Data subject rights (access, correction, deletion, objection) | Law + Engineering | Joint (tenant decides; vendor provides tooling) | planned — no DSR workflow implemented (F10) | `docs/requirements.md` F10 |
| Retention and deletion (incl. backups and vendors) | Law + Contract + Engineering | Joint | planned — no retention schedule or deletion jobs; suspension keeps records | CLAUDE.md §9 |
| Backups and restore | Engineering + Contract | Platform vendor | planned — procedure drafted, AT16 drill **not executed**; RPO 15 min / RTO 4 h are targets, not measured | `docs/runbooks/backup-restore.md` |
| Vendor DPAs and subprocessor list | Contract + Law | Joint, Counsel | requires qualified review — no DPAs recorded; subprocessors not yet chosen except planned Stream | `docs/vendor-verification.md` |
| Telemedicine vendor (Stream Video) | Law + Contract + Engineering | Joint, Counsel | requires qualified review; integration **blocked** and fail-closed (no network/credentials). Recording/transcription to be off by default when built | ADR-0005, R-03, CLAUDE.md §8 |
| Telehealth licensing / clinician authority | Law | Tenant + Counsel | requires qualified review | CLAUDE.md §8 clinical safety, §9 |
| Payments | Law + Contract + Engineering | Joint (tenant merchant; vendor integrates approved hosted gateway) | planned — payment routes fail closed (`503`); no gateway selected; AT11 tested in disabled scope only | `api-isolation.test.ts`, `docs/requirements.md` AT11 |
| Notifications (email/SMS) | Contract + Engineering | Joint | partial: outbox with generic non-PHI templates; external channels suppressed (no approved vendor) | F09, ADR-0007 |
| Incident detection and notification | Law + Contract + Engineering | Joint (vendor detects/contains; tenant notifies per its obligations; counsel defines deadlines) | planned — draft runbook only; no monitoring/alerting; notification obligations require qualified review | `docs/runbooks/incident-response.md` |
| Penetration test / independent security assessment | Engineering + Contract | Platform vendor (independent tester) | planned — required before production; only an internal code review has been done | `docs/test-evidence/2026-11-28-phase2.md`, CLAUDE.md §9 |
| Accessibility (WCAG 2.2 AA target) | Engineering (+ Law where applicable) | Platform vendor; tenant content | partial: automated axe checks and keyboard/RTL E2E on booking scope; manual screen-reader test not run; not a conformance claim | AT13, `tests/e2e/booking.spec.ts` |
| HIPAA (only if US scope ever applies) | Law + Contract | Counsel | not applicable now; requires qualified review if scope changes | CLAUDE.md §9 |

## Open items for owners
1. Counsel: EG and KSA applicability, controller/processor roles, lawful bases, localisation/transfer, telehealth licensing, breach notification.
2. Product owner: hosting region and provider selection; production IdP; telemedicine vendor approval and DPA.
3. Tenant: consent texts, privacy notices, retention schedule, workforce account process, incident contacts.
