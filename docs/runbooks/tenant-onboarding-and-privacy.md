# Runbook: tenant domains, configuration, clinicians, privacy requests, audit verification

Applies from Phase 4 (branch `phase-4-gap-closure`). Synthetic data only until pilot approval. Never paste secrets, tokens or
patient data into tickets or chat.

## 1. Add a tenant domain (F01, migration 0009)
1. Tenant admin → **Domains** → enter the hostname and what it is for (patient site, clinician workspace, administration).
2. The page shows a DNS TXT record **once**: name `_hl-verify.<hostname>`, value `hl-verify=<token>`. Only its SHA-256 is stored.
   If the value is lost, revoke the pending domain and claim it again.
3. The tenant publishes the TXT record with their DNS provider, then selects **Check**. A match sets the domain to *verified*
   and it resolves immediately; until then it never serves the tenant.
4. **Before go-live** (platform team): TLS certificate issued and installed for the hostname, HTTPS check passed, and
   `tls_verified_at` recorded. This is not automated; do not announce the domain before it is done.
5. A hostname used anywhere else gives a generic "conflict": do not tell the tenant which tenant holds it.
6. Revoke: **Revoke** on a non-primary domain stops resolution immediately. Primary domains cannot be revoked from the console.

## 2. Change branding and settings (F01, migration 0008)
Draft → edit → preview and contrast report → **Publish** (confirmation). Publishing is blocked below 4.5:1 text contrast.
Two admins publishing at once: one succeeds, the other is told the published version changed and must reload.
Rollback: **Restore this version** in the history republishes an earlier version as a new one. Requested modules whose
integration is not approved (video, payments, email/SMS, home services) stay off for patients regardless.

## 3. Onboard a clinician (R-19)
1. **Roles**: grant the clinician role to the member.
2. **Clinicians** → *Onboard a clinician*: choose the member, enter Arabic and English names and specialty → profile is *pending*.
3. Add each credential (type, number, issuing authority, validity dates).
4. A **different** administrator verifies the credential against the issuing authority's records (record how in the
   tenant's credentialing procedure). Only a verified, currently valid credential approves the clinician.
5. Link the clinician to services on the **Services** page.

## 4. Data-subject requests (F10, migration 0011)
- **Export**: patients download their own data from *Profile → Your data* (JSON). No staff action needed.
- **Deletion request**: appears under **Privacy requests** as *received*.
  1. **Acknowledge** within the deadline set by counsel for the jurisdiction (EG Law 151/2020, SA PDPL — to be confirmed).
  2. Confirm the requester's identity through the tenant's verification procedure (not through chat or email).
  3. With counsel, decide what can be erased and what must be retained (clinical records, consent ledger, audit and billing
     records have retention duties). **There is no automated erasure**: execution is a reviewed manual change by the
     platform team, recorded in the incident/change log.
  4. **Close** with the matching fixed resolution. The patient sees the result on their profile.

## 5. Retention job
Runs hourly in the worker (`app.retention_purge()`): expired/revoked sessions after 1 day, idempotency keys after 24 h,
notification records after 180 days (proposed; counsel to confirm). Clinical, consent, booking and audit records are not
purged by this job. The log shows counts only.

## 6. Audit chain verification (R-08, migration 0012)
`pnpm audit:verify` with `MIGRATION_DATABASE_URL` set (migration identity). Output: "audit chains intact" or the first
broken row id per chain; exit code 1 on a break → open an incident (runbook `incident-response.md`), preserve the database,
do not "repair" rows. Still to do before pilot: export chain heads (tenant, last `chain_seq`, `hash`) daily to restricted,
write-once storage so a complete rewrite by an owner-level account is also detectable.
