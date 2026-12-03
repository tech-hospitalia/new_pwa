# Runbook: incident response (draft)

Status: **draft, not exercised.** No production environment, on-call rota, monitoring or ticketing exists yet. Roles below are
placeholders. Legal and contractual notification obligations are **to be defined by qualified counsel** for Egypt and Saudi Arabia
(and any other applicable jurisdiction) and by tenant contracts; this runbook states no legal deadlines.

## 1. Severity
| Level | Examples | Response |
|---|---|---|
| SEV1 | Cross-tenant data disclosure (any amount); authentication/session bypass; RLS disabled or runtime role with BYPASSRLS; secret leak (DB, session, IdP, vendor); unauthorized clinical-record access | Immediate containment; **release blocker**; security architect + product owner + counsel engaged |
| SEV2 | Same-tenant authorization flaw without confirmed exposure; audit logging failure; booking integrity defect (double reservation) | Same-day fix or feature disable |
| SEV3 | Degraded availability, outbox backlog/dead letters, non-sensitive UI defect | Normal prioritisation |

## 2. Steps
1. **Detect and open a record**: time (UTC), reporter, affected tenants/surfaces, correlation IDs. Do not paste PHI or secrets into the record.
2. **Contain**
   - Suspend the affected tenant: `UPDATE app.tenants SET status = 'suspended', updated_at = now() WHERE id = $1;` as `hl_migrator`
     (the runtime role cannot update tenants). The API then answers every request on that tenant's hosts with `TENANT_UNAVAILABLE`.
     Records are kept; suspension deletes nothing.
   - Revoke sessions: `UPDATE app.sessions SET revoked_at = now() WHERE tenant_id = $1 AND revoked_at IS NULL;` (or filter by `user_id`).
     Revoked sessions are rejected by the session loader. IdP-side session/token revocation depends on the production IdP (**not selected**, V-02).
   - Disable the affected feature flag server-side, or roll back the application (`release-rollback.md`).
   - Rotate any exposed secret through the secret store (**planned**; locally regenerate `.env`).
3. **Preserve evidence**: query `app.audit_events` (actor, action, resource, purpose, result, correlation ID, timestamp; no clinical content)
   for the window and tenants concerned; export to restricted storage. Audit rows are append-only (triggers reject UPDATE, DELETE and TRUNCATE; `hl_app` has INSERT only).
   Take a database backup before any repair.
4. **Assess**: which tenants, data categories and individuals; whether data left the platform; root cause.
5. **Notify**: tenant (hospital) contacts per contract; regulators and individuals only as determined by counsel for the applicable
   jurisdiction (EG Law 151/2020, KSA PDPL — **requires counsel review**). Vendor incidents follow vendor DPAs (none recorded in this repository).
6. **Recover**: fix forward with tests reproducing the issue; reactivate the tenant (`status = 'active'`) only after sign-off.
7. **Review**: post-incident review, risk register update (`docs/risks.md`), regression test added.

```sql
-- Evidence query example (run as hl_migrator; adjust window)
SELECT occurred_at, tenant_id, actor_user_id, action, resource_type, resource_id, purpose, result, correlation_id
FROM app.audit_events
WHERE occurred_at BETWEEN $1 AND $2 AND (tenant_id = $3 OR tenant_id IS NULL)
ORDER BY occurred_at;
```

## 3. Not yet available
Alerting, tamper-evident audit storage (hash chain planned, R-08), vendor outage runbooks, a tested contact tree and a tabletop exercise.
