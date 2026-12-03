# IdP spike — Amazon Cognito Essentials, me-south-1 (planned, not run)

> **2026-12-03 — under D-77/D-79.** Cognito is the **spike IdP**, not the production IdP: the founder's mandate (D-77) keeps all clinic and patient data in the Kingdom, and Bahrain is not the Kingdom. This spike still runs (D-79) and informs the in-Kingdom choice. To do before it runs: re-sequence killers first with a hard gate, fold in the WhatsApp items W-1–W-8 (Path A only for comparison; Path B, API-owned OTP, is the likely production path), and add the in-Kingdom K-items as a separate plan (IdP brief §00.3).

- **Status:** prepared 2026-12-03. **Not run.** Blocked on **D-12** (no staging AWS account exists). Gate **G3** ("IdP live and spiked", D-70) stays closed until this spike passes, or until a failure is accepted in writing (G10).
- **Decision context:** D-72 (advisor, in writing): the IdP may stay in AWS. The recommendation is **Cognito Essentials in me-south-1 (Bahrain)**, conditional on this spike (`docs/decisions/idp-brief-2026-12-02.md` §2, §7). Items **S-06** (white-label sign-in) and **S-07** (Arabic managed login) can **reverse the choice to Auth0** (brief §8).
- **Scope of these files:** a plan (this README), a runner (`spike.sh`) and a helper (`probe.mjs`). They create **no** AWS account or resource. They contact no vendor, except the AWS APIs of an approved staging account once it exists.
- **Data:** **synthetic test identities only.** The script refuses to run unless `SPIKE_SYNTHETIC_ONLY=yes` and the pool carries the tag `data=synthetic-only` (the D-67 staging convention).

## 1. Files

| File | Purpose |
|---|---|
| `spike.sh` | Bash runner (`set -euo pipefail`). Validates inputs, applies guards, runs S-01…S-12, prints `PASS`/`FAIL`/`MANUAL`/`BLOCKED` and writes evidence. `--dry-run` shows the plan with no network calls. `--interactive` adds the human-assisted sign-ins. `--only S-xx,…` runs a subset. |
| `probe.mjs` | Node 22 helper with no new dependency. It does standard OIDC/HTTP: discovery, JWKS signature check, code + PKCE as a spike-only relying party on `localhost`, refresh, RFC 7009 revocation and userinfo. It also runs the unauthenticated Cognito enumeration probes and the opt-in sign-in burst. For the sign-in-page checks it uses the repo's own `@playwright/test`. It is spike tooling under `infra/`: the application imports nothing from it, and no AWS SDK is added anywhere (D-68, `packages/web-bff/src/cloud-neutral.test.ts`). |

The AWS CLI is used only by `spike.sh` (and by `probe.mjs rp-session` for `admin-user-global-sign-out`). It covers pool settings, `list-users`, `admin-*` user actions, CloudTrail and Service Quotas.

## 2. Status values and evidence

- **PASS:** every pass criterion was observed. `record()` downgrades a PASS to MANUAL when no evidence file exists.
- **FAIL:** an observed result breaks a criterion. The item's "fail means" line says whether to continue, mitigate or reverse.
- **MANUAL:** the automated parts passed, but a human step is still needed (an Arabic visual check, MFA on a device, an OTP inbox, a written edge-path note). The human records the result in `results.tsv` with a note.
- **BLOCKED:** a prerequisite is missing: a tool, an optional input, or **application code not yet built** (re-key tool, revoke-all, off-boarding).

Evidence goes to `docs/test-evidence/<UTC date>-idp-spike/`:
- `run.json`: approval reference, pool, model, time box, git commit, start time;
- `results.tsv`: item, status, timestamp, note, evidence file;
- one JSON (or PNG, or CSV) per check.

No token, password, client secret or full subject is written: subjects in RP evidence are SHA-256 prefixes. `describe-user-pool-client` output always has `ClientSecret` removed before it is saved. The raw `list-users` export stays in a mode-700 temporary directory **outside the repository** and is deleted on exit unless `SPIKE_KEEP_RAW_EXPORT=1`.

## 3. Prerequisites (all must hold before a real run)

1. **Account (D-12):** an approved **staging** AWS account, separate from any production account. A named approver authorises pool creation, and their reference goes in `SPIKE_APPROVAL_REF`. The script checks the caller account against `SPIKE_AWS_ACCOUNT_ID`.
2. **Region opt-in:** **me-south-1 is an opt-in region** (D-67). Enable it on the account first. The script refuses any other region and any pool whose ARN is not in me-south-1.
3. **Plan:** the user pool's feature plan is **Essentials** (not Lite, not Plus). S-01 fails on any other tier.
4. **Budget alarm:** set up before the pool exists.
   - An AWS Budgets monthly cost budget on the account, with alerts at 50 %, 80 % and 100 % to the approver and to engineering. *Proposed amount: USD 50.* This is an assumption: the approver sets it.
   - The SMS account spending limit set low, with the SMS sandbox on and sending **only to verified test numbers**.
5. **Time box:** *proposed* 5 working days from approval, set as `SPIKE_TIME_BOX_ENDS`. The script refuses to run after that date. Extending the time box needs the approver again.
6. **Teardown (at the end of the time box, by the approver or through IaC; the script does not delete anything):**
   - delete the spike-only app clients (RP client, burst client), the user pool(s), the custom domains, the ACM certificates in us-east-1, the DNS records and any SES identity and SMS configuration created for the spike;
   - check that the clinician user is enabled again (the script re-enables it on exit, from a marker file);
   - delete any kept raw export;
   - keep the budget alarm until the month's bill closes;
   - record the teardown in `results.tsv`.
7. **Staging deployment of our API** (this also needs the D-12 account, D-51):
   - the current image with `NODE_ENV=production`;
   - `AUTH_ISSUER=https://cognito-idp.me-south-1.amazonaws.com/<pool-id>`;
   - `AUTH_CLIENT_ID` and `AUTH_CLIENT_SECRET` from the secret manager;
   - the two synthetic tenants seeded on verified staging hosts;
   - `GET /api/v1/health/ready` returns 200 (the script checks this).
8. **Pool configuration** (created by the approver in the console or through IaC, **not** by this script):
   - tag `data=synthetic-only`;
   - the API app client: code flow only, scope `openid`, a client secret, callback `https://<tenant-host>/api/v1/auth/callback` for both tenants, sign-out URLs `https://<tenant-host>/`, token revocation on, ID-token lifetime 5 min, `PreventUserExistenceErrors=ENABLED`;
   - a **spike-only RP client** with callback `http://localhost:8765/cb` and the **same token settings** (S-08 checks this);
   - optionally, a burst client with `ALLOW_USER_PASSWORD_AUTH` (S-12 only, deleted at teardown);
   - MFA OPTIONAL or ON with TOTP (and passkeys if offered);
   - email (SES identity) and SMS in me-south-1;
   - the sign-in domain(s) for the chosen white-label model (S-06).
9. **Synthetic identities only:**
   - `syn-patient-a` and `syn-patient-b`: email in a team-controlled test mailbox domain and a sandbox-verified test phone;
   - `syn-clinician-a` and `syn-admin-a`: TOTP on a test authenticator device.
   - No real names, numbers or addresses. No production data. No real patient ever signs in.
10. **Operator machine:**
    - AWS CLI v2, `jq`, `curl`, Node ≥ 22.12 with `pnpm install` done at the repo root;
    - `pnpm exec playwright install chromium`;
    - a display for `--interactive` runs.
11. **IAM for the operator (staging account only):**
    - `cognito-idp`: `Describe*`, `List*`, `Get*`, `AdminGetUser`, `AdminDisableUser`, `AdminEnableUser`, `AdminUserGlobalSignOut`;
    - `cloudtrail:LookupEvents`;
    - `servicequotas:ListServiceQuotas`;
    - `sts:GetCallerIdentity`;
    - optionally `secretsmanager:GetSecretValue` on the spike secrets.

## 4. Inputs

All inputs are environment variables, documented at the top of `spike.sh`. Secrets are passed as **references**, never as values:
- `env:NAME`;
- `file:/path`;
- `aws-sm:<id>`.

A plain value in a `*_REF` variable is refused.

**Required:**
- `SPIKE_REGION` (must be `me-south-1`)
- `SPIKE_AWS_ACCOUNT_ID`
- `SPIKE_APPROVAL_REF`
- `SPIKE_TIME_BOX_ENDS`
- `SPIKE_SYNTHETIC_ONLY=yes`
- `SPIKE_USER_POOL_ID`
- `SPIKE_CLIENT_ID`
- `SPIKE_CLIENT_SECRET_REF`
- `SPIKE_STAGING_BASE_URL`
- `SPIKE_TENANT_A_HOST` and `SPIKE_TENANT_B_HOST`
- `SPIKE_TENANT_{A,B}_BRAND_TEXT`
- `SPIKE_TENANT_{A,B}_LOGIN_HOST`
- `SPIKE_WHITELABEL_MODEL` (`pool-per-tenant` | `shared-host` | `custom-ui`)
- `SPIKE_PATIENT_A_USERNAME`
- `SPIKE_CLINICIAN_A_USERNAME`

**Optional:**
- `SPIKE_RP_CLIENT_ID` with `SPIKE_RP_CLIENT_SECRET_REF`
- `SPIKE_CONNECT_VIA_STAGING=1`: tenant hosts that are not in DNS are connected to the staging host through `curl --connect-to` and Chromium host rules
- `SPIKE_MAX_ID_TOKEN_MINUTES` (default 5)
- `SPIKE_OFFBOARDING_READY`
- `SPIKE_ALLOW_BURST` with `SPIKE_BURST_CLIENT_ID`, `SPIKE_BURST_CLIENT_SECRET_REF`, `SPIKE_PATIENT_A_PASSWORD_REF` and `SPIKE_BURST_N`
- `SPIKE_EXPORT_MAX_USERS`
- `SPIKE_KEEP_RAW_EXPORT`

**Order of a real run:**
1. `--dry-run`;
2. an automated run;
3. `--interactive` for the human-assisted parts;
4. the manual steps below, recorded in `results.tsv`.

## 5. The 12 spike items

The numbering follows brief §7. Legend: **[A]** automatable, **[I]** automatable with a human signing in (`--interactive`), **[M]** manual, **[B]** blocked on application code that is not built.

### S-01 — Essentials in me-south-1; data paths in-region (brief item 1) — [A] + [M]
- **Question:** is the pool on Essentials in me-south-1, and do email, SMS, analytics and replication stay in-region? Where does TLS for the sign-in pages terminate?
- **Test:**
  1. `aws cognito-idp describe-user-pool`: read `UserPoolTier`, the ARN region, `EmailConfiguration.SourceArn` (SES region) and `SmsConfiguration.SnsRegion`.
  2. `list-user-pool-clients`, then `describe-user-pool-client` for each client: `AnalyticsConfiguration` must be empty.
  3. Manual: write down the edge path for the managed-login domain (CloudFront, certificate in us-east-1) and the region that sends Cognito-default email, if default email is used.
- **Pass:** tier `ESSENTIALS`; ARN, SES and SMS in me-south-1; no analytics; no replication; the edge path documented.
- **Evidence:** `pool.json`, `s01-data-paths.json`, and the edge-path note.
- **Fail means:** **mitigate.** Record each off-region path in the M8 table (brief §5) and the DPIA. Reverse only if counsel rejects a path that cannot be turned off.

### S-02 — OIDC code + PKCE through our API, two tenants (brief item 2) — [A] + [I]
- **Question:** does our unchanged API (`oidc.ts`, `auth.controller.ts`) sign in against the pool by configuration alone?
- **Test:**
  1. Fetch the discovery document and JWKS. `issuer` must equal `AUTH_ISSUER` exactly, with `code`, `client_secret_basic` and RS256 advertised.
  2. `curl https://<tenant>/api/v1/auth/login` for A and B. The `302` must go to the discovered authorization endpoint with our `client_id`, `redirect_uri=https://<tenant>/api/v1/auth/callback`, `response_type=code`, an S256 challenge, `state`, `nonce`, `scope=openid`, `prompt=login` and `max_age=0`.
  3. `GET` the authorize URL. The response must not be an IdP error such as `redirect_mismatch`.
  4. With `--interactive`, headed Chromium opens `/api/v1/auth/login` on each tenant. The tester signs in, and then `GET /api/v1/me` must return 200 with a session.
- **Pass:** steps 1–4 observed on both tenants with **no code change**, only environment values.
- **Evidence:** `s02-discovery.json`, `s02-login-<host>.json`, `s02-signin-<host>.json`.
- **Fail means:** **mitigate** when the cause is configuration. **Reverse** only if the IdP cannot do standard code + PKCE with a client secret, which is not expected.

### S-03 — Fresh re-authentication proof (brief item 3) — [A] + [I]
- **Question:** do `prompt=login` and `max_age=0` always force credential entry, and does the ID token always carry a fresh `auth_time`?
- **Test:**
  1. From S-02, confirm that the API sends both parameters.
  2. With `--interactive`, the spike relying party (`probe.mjs rp-session`, `localhost` callback, same parameters as the API) signs the synthetic patient in **twice in the same browser**.
  3. Check `iat − auth_time ≤ 120 s` each time, and that `auth_time` strictly increases.
  4. The tester also answers whether the password form was shown the second time.
- **Pass:** fresh and increasing `auth_time` on both sign-ins, and the form was shown again.
- **Evidence:** `rp-patient.json` (claim names, `auth_time` ages, the tester's answer).
- **Fail means:**
  - If `auth_time` is fresh but the second sign-in is silent: **mitigate.** Rely on the API's `auth_time` check (D-48) and refuse a missing `auth_time`.
  - If `auth_time` is missing or stale: **reverse-level** for the D-48 control. Escalate to the advisor.
  - On pass: build the D-48 follow-up, refusing a missing `auth_time` (code).

### S-04 — Workforce MFA and its proof in the token (brief item 4) — [A] + [I]
- **Question:** can provider and admin users be held to TOTP or passkey (never SMS-only), and does the ID token carry a claim our API can check (`amr`/`acr`)?
- **Test:**
  1. `get-user-pool-mfa-config`: MFA must not be OFF, and TOTP must be enabled.
  2. `admin-get-user <clinician>`: only `UserMFASettingList` and `PreferredMfaSetting` are kept. The list must contain `SOFTWARE_TOKEN_MFA` or `WEB_AUTHN`.
  3. With `--interactive`, the clinician signs in with the TOTP device through the spike relying party. Record `amr`/`acr` from the **signature-verified** ID token.
- **Pass:** a workforce factor is enforced, and an MFA claim is present and mapped to the D-52 per-surface step-up table. The mapping is a human review, so a present claim gives MANUAL and the reviewer closes it. R-11 closes only on this evidence.
- **Evidence:** `s04-mfa.json`, `rp-clinician.json`.
- **Fail means:** **mitigate** first: a separate workforce pool or app client with MFA "required", plus a per-surface issuer/client check in the API (code change). **Reverse** only if no separation works (brief §8 item 3).

### S-05 — Patient sign-up, OTP, recovery, no enumeration (brief item 5) — [A] + [M]
- **Question:** do sign-up, OTP and recovery work through verified channels only, with no account enumeration and generic messages?
- **Test:**
  1. From the pool and API client settings, check:
     - `PreventUserExistenceErrors=ENABLED`;
     - `AccountRecoverySetting` uses only `verified_email`/`verified_phone_number`;
     - `AutoVerifiedAttributes`;
     - the message templates, saved for review.
  2. `ForgotPassword` for a random `@example.invalid` user (sends nothing). The response must not reveal that the user does not exist.
  3. `SignUp` with the **existing** synthetic patient's username and a random password (no account is created). The response must not reveal that the account exists.
  4. Manual: sign up as a new synthetic patient on a test phone and in a test inbox; receive the OTP; recover the password; check that every message is generic, with no clinical content, in Arabic and English.
- **Pass:** steps 1–3 observed, and step 4 completed by a human.
- **Evidence:** `s05-signup-recovery.json`, `s05-enumeration.json`, and the tester's notes and screenshots of the messages.
- **Fail means:**
  - Enumeration through `SignUp` (Cognito may return `UsernameExistsException`): **mitigate** with a pre-sign-up trigger or generic UI copy. If the managed UI cannot hide it, this joins the custom-UI case (S-07).
  - No Arabic OTP or messages: **mitigate** with custom message templates.

### S-06 — (a) White-label sign-in under each tenant's own branded host (brief item 6; advisor item (a))
**[A]** headless browser · **[I]** completed sign-in

- **Why this item:** Cognito allows **only one custom sign-in domain per user pool**, and the domain's certificate must be in ACM **us-east-1** (search-sourced, confirm).
- **Question:** which model gives white-label tenants their own branded sign-in? The three candidates:
  - **pool-per-tenant**: one pool and one custom domain per tenant;
  - **shared-host**: one shared platform login host, styled per app client;
  - **custom-ui**: our own sign-in UI on each tenant host.
- **Test** (with `SPIKE_WHITELABEL_MODEL` set to the model under test):
  1. `describe-user-pool-domain` for each expected login host: owner pool, status, certificate region.
  2. Headless Chromium starts at `https://<tenant>/api/v1/auth/login` for A and B and follows to the sign-in page. Check:
     - the final host is **that tenant's own** login host;
     - that tenant's brand text is visible;
     - **the other tenant's brand text is absent**.
     A screenshot is saved for each tenant.
  3. With `--interactive`, S-02 completes a sign-in on both tenants.
  4. Manual: check the email and SMS sender and wording, the error pages and the sign-out page for cross-brand leakage.
- **Pass (advisor):** tenant A and tenant B each sign in under **their own branded host**, and **neither tenant ever sees the other's brand**.
- **Evidence:** `s06-domain-<host>.json`, `s06-brand-<host>.json`, `s06-<host>.png`, `s02-signin-<host>.json`.
- **If it fails, record the chosen fallback and its cost.** The script prints the model's fallback line. The costs below are engineering estimates, not quotes.

| Fallback | What it takes | Estimated cost |
|---|---|---|
| **Pool per tenant** | **Code:** today the API has one `AUTH_ISSUER` and one `AUTH_CLIENT_ID` (`env.ts`), one cached discovery config (`OidcService`) and one exact issuer check (`auth.controller.ts`). These become a per-tenant issuer, client and secret reference, resolved from the server-side tenant. The work includes an ADR, a threat-model update, and unit, integration and E2E tests with two dev-IdP issuers. **Ops:** per tenant, one pool, one custom domain, one us-east-1 ACM certificate, DNS, an app client and MFA/SES/SMS configuration, all through IaC. **Side effects:** a clinician who works for two tenants has two identities and two MFA enrolments; there is a per-account pool quota (unverified); S-11 has to run per pool. | ~1.5–2.5 engineer-weeks once; ~0.5–1 day per tenant onboarding after automation; no licence change expected (MAU pricing, search-sourced) |
| **Shared platform login host** | Brand by style per app client on one host (for example `login.<platform-domain>`). It **fails "own branded host" by design**, so it needs a written risk acceptance (G10) and product agreement that hospitals accept a platform host in the address bar. Style per tenant also needs **one app client per tenant**, which is the same multi-client code change minus multi-issuer. | ~1 engineer-week for multi-client, or 0 with one unbranded style; commercial cost: unmet hospital requirement |
| **Custom sign-in UI** | Our own bilingual pages on each tenant host calling the Cognito user-pool APIs: `InitiateAuth`/`RespondToAuthChallenge`, `SignUp`/`ConfirmSignUp`, `ForgotPassword`, TOTP and passkey enrolment. **The application then handles passwords and MFA codes**: a threat-model and ASVS scope change, and a larger pen-test scope. A Cognito-specific API sits in the request path, which conflicts with D-68 and the cloud-neutral test unless an ADR approves one isolated adapter. OIDC portability weakens (S-11). | ~4–8 engineer-weeks (patient + workforce, Arabic and English) plus a security review; the **same build** as the S-07 fallback, so the costs are not additive |

- **Fail means:**
  - Pool-per-tenant passes: **continue** (with the code change).
  - Only the shared host is possible and hospitals require their own domain: **reverse to Auth0** (Enterprise multiple custom domains), or accept the shared host in writing.
  - The custom UI is chosen: see S-07.

### S-07 — (b) Arabic in the managed sign-in (brief item 7; advisor item (b)) — [A] + [M]
- **Why this item:** no Arabic was found in Cognito managed login's documented languages (search-sourced, confirm).
- **Question:** does the hosted/managed sign-in support a full **Arabic RTL** flow: sign-in, sign-up, MFA and recovery?
- **Test:**
  1. Headless Chromium at **320 px** follows our API's login on tenant A, then reloads the sign-in page with `lang=ar&ui_locales=ar`. Check for Arabic script in the rendered text, `dir=rtl` and no horizontal scroll. A screenshot is saved.
  2. Manual, keyboard only at 320 px with a screen reader spot-check (AT13):
     - Arabic sign-in, wrong-password error, sign-up, OTP entry;
     - TOTP set-up and challenge;
     - forgot-password and reset;
     - every error and status text in Arabic;
     - no mirrored Latin text, nothing clipped.
  3. Manual: check whether the managed-login branding editor can override **every** string, as a partial fallback (unverified).
- **Pass (advisor):** a **full Arabic RTL** sign-in, sign-up, MFA and recovery flow, with every step observed.
- **Evidence:** `s07-arabic-<host>.json`, `s07-arabic-320.png`, and the tester's walk-through notes and screenshots.
- **If it fails:**
  - The fallback is the **custom sign-in UI** in the S-06 table (~4–8 engineer-weeks plus a security review, and the D-68 adapter exception).
  - Before this fallback is chosen, record the threat-model change in an ADR.
- **Fail means:** **reverse to Auth0** if the custom UI is rejected **and** Auth0 Universal Login passes the same Arabic test (brief §8 item 2). Otherwise mitigate with the custom UI.
- **Code note:** the API sends no `lang`/`ui_locales` today (S-02 records this). Even with Arabic support, `oidc.ts` would need to pass the tenant or user locale (a small change).

### S-08 — Token lifetimes and refresh tokens (brief item 8) — [A] + [I]
- **Question:** what are the configurable ID, access and refresh lifetimes? Is the ID token the shortest that works (we use it only at the callback)? Is a refresh token issued although we request `scope=openid` only, and can it be revoked?
- **Test:**
  1. `describe-user-pool-client` for the API client and the RP client (secret removed). Check:
     - flows are exactly `[code]`;
     - no `USER_PASSWORD_AUTH`/`ADMIN_USER_PASSWORD_AUTH` on the API client;
     - both tenants' callback URLs are registered;
     - token revocation is on;
     - the ID token lasts ≤ `SPIKE_MAX_ID_TOKEN_MINUTES`;
     - the RP client has the same token settings as the API client.
  2. With `--interactive`, observe the ID and access TTLs, whether a refresh token was issued, and RFC 7009 revocation of it.
- **Pass:** short ID token and no refresh token issued. A refresh token that is issued but can be revoked is a FAIL whose meaning is mitigate.
- **Evidence:** `s08-token-settings.json`, `rp-patient.json`.
- **Fail means:** **mitigate.** The API revokes any refresh token at the callback: a code change in `oidc.ts`, which today discards the token without revoking it. If revocation is impossible, record the residual risk for G10. Not a reversal.

### S-09 — Global sign-out, disable, RP-initiated logout (brief item 9) — [A] + [I] + [M]
- **Question:** what do `AdminUserGlobalSignOut` and `AdminDisableUser` do to tokens, new sign-ins and the managed-login session cookie? Does RP-initiated logout work?
- **Test:**
  1. `curl https://<login host>/logout?client_id=…&logout_uri=https://<tenant>/` must return a 302 to the registered URL. Record whether discovery advertises `end_session_endpoint`.
  2. With `--interactive`, after the clinician signs in:
     - refresh works (baseline);
     - run `admin-user-global-sign-out`;
     - refresh must be refused, and userinfo must refuse the old access token.
  3. `admin-disable-user`. The tester tries to sign in and records whether the sign-in was refused and the form was shown. The clinician is then re-enabled.
- **Pass:** all of the above observed. **Plus the R-16 code item:** our sign-out calls the IdP logout. Today `auth.controller.ts logout` revokes the app session only, so that part stays open until it is built.
- **Evidence:** `s09-logout.json`, `rp-clinician.json`.
- **Fail means:** **mitigate.** The compensating control is our server-side sessions (brief §6). This becomes a reversal only together with an S-10 failure.

### S-10 — Back-channel compensating control end to end (brief item 10) — [B] + [A] probe
- **Question:** when a synthetic clinician is disabled at the IdP, does application access end within the stated bound? Immediately through our off-boarding action, or within N minutes through reconciliation, with both steps in the audit trail?
- **Test:**
  - **Now:** a reconciliation-input probe. `admin-disable-user`, then `list-users --filter 'status = "Disabled"'` must find the user's `sub` (timed), then `admin-enable-user`.
  - **When built** (`SPIKE_OFFBOARDING_READY=1`): run the staging off-boarding E2E and attach the audit rows.
- **Pass:** access ends within the bound, and the audit shows both steps.
- **Evidence:** `s10-reconcile-probe.json`, plus the E2E output and audit rows later.
- **Status today:** **BLOCKED.** `app.revoke_user_sessions`, the admin off-boarding action, the IdP admin adapter (outbox job) and the reconciliation job are not built (brief §6.2).
- **Fail means:** **mitigate** (tighter workforce bound, brief §6.2 item 4). If neither path can bound access, escalate: it argues for back-channel logout (Auth0 Enterprise).

### S-11 — Exit cost: export trial and re-link to another issuer (brief item 11, §4) — [A] + [B]
- **Question:** what does leaving Cognito cost? Cognito **cannot export password hashes or MFA secrets** (search-sourced, confirm), and our database keys users by **`(idp_issuer, idp_subject)`** through `app.upsert_user_identity`. After a change of issuer, a returning user would become a **new, empty user**.
- **Test:**
  1. `list-users` paginated at 60 per page. Count the calls and the seconds.
  2. `admin-get-user` for each user, up to `SPIKE_EXPORT_MAX_USERS`.
  3. Record:
     - the attribute set;
     - the top-level fields;
     - any field that looks like a password, hash, secret or seed (the expectation is none);
     - users with a verified email, users with a verified phone, users with **neither** (they can only be re-linked through support);
     - users who need MFA re-enrolment.
  4. Write `s11-relink-plan.csv`: `old_issuer`, `old_subject`, `relink_path` (`forced-reset-email` | `forced-reset-phone` | `support-only`) and `mfa_reenrol`. This is the input the re-key tool needs.
  5. **Blocked on code** until the following exist:
     - a migrator-only, audited, idempotent re-key function `(old_issuer, old_sub) → (new_issuer, new_sub)`;
     - a second test provider holding the imported synthetic users. The dev `oidc-provider` has a hard-coded account allowlist, so it needs a test-only change, or Keycloak if an ADR approves it.
     Then re-key and prove with the integration suite that each synthetic patient sees the same bookings. Rehearse both credential paths: a forced reset, and just-in-time migration with Cognito kept running and `USER_PASSWORD_AUTH` enabled only for the migration window.
  6. Manual: test whether a passkey made on a custom domain we control still works after a move to another IdP on the same domain (unverified).
- **Pass:** 100 % of synthetic users re-linked, zero orphaned records, and a runbook with measured time and effort.
- **Evidence:** `s11-export-summary.json`, `s11-relink-plan.csv`, and the runbook once written.
- **Fail means:** **mitigate.** Build the re-key tool before go-live. The portability must-have (scope A) is unmet until this item passes. A reversal only if the measured re-link (for example a large `support-only` share) is judged unacceptable.

### S-12 — Audit logs, quotas, sign-in burst (brief item 12) — [A] + [M]
- **Question:**
  - Does CloudTrail capture admin and sign-in events in enough detail for F10, with no PHI?
  - Does user-activity log export need **Plus**?
  - Do the request-rate quotas hold under a 10× sign-in burst, and what happens when a quota is hit?
- **Test:**
  1. `cloudtrail lookup-events` for `cognito-idp` over the last 24 h. Keep only event names, times, identity type and **request-parameter keys** (no values).
  2. `get-log-delivery-configuration`. The raw result is kept, because an error may mean the feature needs Plus.
  3. `service-quotas list-service-quotas --service-code cognito-idp`.
  4. Optional (`SPIKE_ALLOW_BURST=1`): `SPIKE_BURST_N` parallel `InitiateAuth` calls on the spike-only burst client. Tally the outcomes, including throttling. Set N to 10× the agreed peak.
  5. Manual: review the events for PHI and for sign-in coverage. Confirm the UI fails closed to "try again" and that no whole clinic is locked out.
- **Pass:** events are sufficient with no PHI; the Plus need is decided; the burst behaviour is documented and fails closed.
- **Evidence:** `s12-audit-quotas.json`, `s12-burst.json`.
- **Fail means:**
  - Plus is required: **continue with the cost change** ($0.02/MAU and no free tier, third-party figure, unverified). Re-price brief §3.
  - Quotas too low: request a quota increase.
  - PHI in the logs: **mitigate** by keeping clinical data out of IdP attributes.

## 6. Where the brief and the code disagree

1. **White-label model (b) also needs a code change.** Brief §7 item 6 notes a multi-issuer change only for (a). But per-tenant style is per **app client**, and the API has one `AUTH_CLIENT_ID` (`apps/api/src/config/env.ts`) and one cached discovery config (`oidc.ts`). So (b) also needs a multi-client change. (a) needs multi-issuer **and** multi-client.
2. **"A user of tenant A cannot get a session on tenant B" (item 6 pass).** Data isolation holds (RLS, memberships). But with a **shared pool**, any identity that authenticates on tenant B **is given a session there and self-enrolled as a patient** (`auth.controller.ts` callback, policy `self_enrol_patient`, membership reads scoped to the tenant). This is likely intended for patients, but it is not what the sentence says. F02 consent and notices for tenant B must still be shown.
3. **Locale is not sent to the IdP.** `oidc.ts` sends no `lang`/`ui_locales`, so even a managed login that supports Arabic would not open in the tenant's or user's language without a code change. Brief item 7 assumes `lang=ar` reaches the IdP.
4. **Refresh tokens.** D-50 says "no refresh tokens (`scope=openid`)". The brief says refresh tokens are "not requested, or are revoked". The code requests `openid` only, but if Cognito issues a refresh token on the code grant anyway (S-08 observes this), `exchange` discards it **without revoking it**, and it stays valid at the IdP for its lifetime. The brief is right that we keep no IdP token.
5. **RP-initiated logout (R-16).** Brief item 9 expects "RP-initiated `/logout` works from our sign-out". `auth.controller.ts logout` only revokes the app session and clears the cookie, with no IdP logout redirect. Cognito's `/logout?client_id&logout_uri` also differs from the standard OIDC `end_session_endpoint` (S-09 records whether discovery advertises one).
6. **Missing `auth_time` is tolerated today.** `authenticatedAtFrom` returns `null` when `auth_time` is absent (this is the documented D-48 behaviour). Brief item 3 makes refusing it a follow-up after S-03 passes. This is consistent, but the code does not yet refuse.
7. **Brief item 9 wording.** It says global sign-out and disable "stop new sign-ins straight away". `AdminUserGlobalSignOut` revokes tokens. Only `AdminDisableUser` should stop new sign-ins. S-09 tests the two separately.
8. **ADR-0003 is stale.** It still says idle 30 min / absolute 12 h for every surface. `packages/domain/src/index.ts` `SESSION_LIMITS` is per surface (D-50: clinician and admin 15 min / 8 h), which is what the brief cites. `SESSION_LIMITS` has no separate supervisor entry: the brief's "admin and supervisor" maps to the admin surface.
9. **Second provider for the export trial.** Brief §4 step 4 says to import into the dev `oidc-provider`. `infra/dev-idp/src/server.js` has a hard-coded synthetic account allowlist and no import path, so the trial needs a test-only change there (or an ADR for Keycloak).

## 7. Assumptions

- The issuer is `https://cognito-idp.me-south-1.amazonaws.com/<pool-id>`, and the discovery document's `authorization_endpoint` is on the pool's sign-in domain. Which domain is used when both a prefix and a custom domain exist is **unverified**; S-06 observes the final host.
- Cognito ID tokens are RS256 JWTs whose `kid` is in the JWKS, and access tokens are JWTs. If the access token is opaque, `access_token_ttl_s` is recorded as `null`.
- `prompt`, `max_age`, `lang` and `ui_locales` are accepted on the authorize endpoint (brief §10 sources, search-sourced). The `/oauth2/revoke` path is used when discovery advertises no revocation endpoint.
- `list-users --filter 'status = "Disabled"'` is a valid filter (to verify in S-10). `--limit 60` is the maximum page size.
- The `cognito-idp` `ForgotPassword`, `SignUp` and `InitiateAuth` JSON calls work unsigned with `SECRET_HASH` (HMAC-SHA256 of username + client id). The `SignUp` probe runs only when the username is a unique attribute (`UsernameAttributes` set), so it cannot create a second account.
- `get-log-delivery-configuration` may error when the feature is not configured or needs Plus, so its raw output is kept for a human to read.
- The tenant brand texts are visible text on each tenant's sign-in page. Image-only branding needs the screenshots.
- The proposed budget (USD 50) and time box (5 working days) are for the approver to change.
- The fallback costs are engineering estimates, not measurements.
- The staging API runs with `NODE_ENV=production` behind TLS on the verified tenant hosts.

**Checks run on 2026-12-03:**
- `bash -n spike.sh`: OK.
- `eslint infra/idp-spike/`: OK.
- `probe.mjs discovery` and `inspect-authorize` against the local dev IdP: PASS, and a planted `prompt=none` was detected as FAIL.
- The jq programs for S-08 and S-11 were run on synthetic fixtures.

**Not run:** `shellcheck`. It is not installed here, and installing it was not approved in this session. Run `shellcheck infra/idp-spike/spike.sh` before the first real run.

## 8. Dry-run output

Actual output of `env -i PATH="$PATH" HOME="$HOME" SPIKE_REGION=me-south-1 bash infra/idp-spike/spike.sh --dry-run` (2026-12-03, exit 0). Only the region was set, because no staging account exists yet:

```text
IdP spike — DRY RUN (no network calls, no AWS calls, no files written)
Target: Amazon Cognito Essentials, region me-south-1; evidence would go to docs/test-evidence/2026-12-03-idp-spike/

Inputs:
  SPIKE_REGION                   me-south-1
  SPIKE_AWS_ACCOUNT_ID           MISSING
  SPIKE_APPROVAL_REF             MISSING
  SPIKE_TIME_BOX_ENDS            MISSING
  SPIKE_SYNTHETIC_ONLY           MISSING
  SPIKE_USER_POOL_ID             MISSING
  SPIKE_CLIENT_ID                MISSING
  SPIKE_CLIENT_SECRET_REF        MISSING
  SPIKE_STAGING_BASE_URL         MISSING
  SPIKE_TENANT_A_HOST            MISSING
  SPIKE_TENANT_B_HOST            MISSING
  SPIKE_TENANT_A_BRAND_TEXT      MISSING
  SPIKE_TENANT_B_BRAND_TEXT      MISSING
  SPIKE_TENANT_A_LOGIN_HOST      MISSING
  SPIKE_TENANT_B_LOGIN_HOST      MISSING
  SPIKE_WHITELABEL_MODEL         MISSING
  SPIKE_PATIENT_A_USERNAME       MISSING
  SPIKE_CLINICIAN_A_USERNAME     MISSING

A real run would REFUSE (exit 2):
  - missing SPIKE_AWS_ACCOUNT_ID
  - missing SPIKE_APPROVAL_REF
  - missing SPIKE_TIME_BOX_ENDS
  - missing SPIKE_SYNTHETIC_ONLY
  - missing SPIKE_USER_POOL_ID
  - missing SPIKE_CLIENT_ID
  - missing SPIKE_CLIENT_SECRET_REF
  - missing SPIKE_STAGING_BASE_URL
  - missing SPIKE_TENANT_A_HOST
  - missing SPIKE_TENANT_B_HOST
  - missing SPIKE_TENANT_A_BRAND_TEXT
  - missing SPIKE_TENANT_B_BRAND_TEXT
  - missing SPIKE_TENANT_A_LOGIN_HOST
  - missing SPIKE_TENANT_B_LOGIN_HOST
  - missing SPIKE_WHITELABEL_MODEL
  - missing SPIKE_PATIENT_A_USERNAME
  - missing SPIKE_CLINICIAN_A_USERNAME

Guards a real run applies before any item: aws/jq/curl/node present; caller account == SPIKE_AWS_ACCOUNT_ID;
pool Arn region == me-south-1; pool tag data=synthetic-only; staging /api/v1/health/ready == 200.
Mode: automated (human-dependent parts -> MANUAL)

S-01  Essentials plan in me-south-1; every data path in-region
      mode: auto + manual (edge/TLS path)
      would: aws cognito-idp describe-user-pool / list-user-pool-clients / describe-user-pool-client (secret stripped): UserPoolTier=ESSENTIALS, Arn region, SES SourceArn region, SnsRegion, per-client AnalyticsConfiguration empty
      status: NOT RUN (dry run)
S-02  OIDC code + PKCE through our API (/auth/login, /callback) on two tenants
      mode: auto + interactive (browser sign-in)
      would: GET <issuer>/.well-known/openid-configuration + JWKS; curl https://<tenant>/api/v1/auth/login for A and B -> inspect the 302 (client_id, redirect_uri, S256, state, nonce, prompt, max_age); GET the authorize URL (no IdP error); interactive: Chromium sign-in, then GET /api/v1/me = 200
      status: NOT RUN (dry run)
S-03  Fresh re-authentication: prompt=login + max_age=0 -> fresh auth_time
      mode: auto + interactive
      would: from S-02: prompt=login & max_age=0 sent; interactive: spike RP signs the patient in twice -> auth_time fresh (<=120 s at iat) and strictly increasing
      status: NOT RUN (dry run)
S-04  Workforce MFA (TOTP/passkey, not SMS-only) and a checkable MFA claim
      mode: auto + interactive (MFA device)
      would: aws cognito-idp get-user-pool-mfa-config; admin-get-user <clinician> (MFA settings only); interactive: clinician sign-in -> amr/acr in the verified ID token
      status: NOT RUN (dry run)
S-05  Patient sign-up, OTP, recovery; no account enumeration; generic messages
      mode: auto + manual (OTP inbox/phone)
      would: pool settings (PreventUserExistenceErrors, AutoVerifiedAttributes, AccountRecoverySetting, message templates); ForgotPassword for a random @example.invalid user; SignUp with the existing synthetic username
      status: NOT RUN (dry run)
S-06  (a) White-label sign-in: each tenant on its own branded host, no cross-brand
      mode: auto (headless browser) + interactive
      would: describe-user-pool-domain for each login host (ACM cert region); headless Chromium: /api/v1/auth/login on A and B -> final host == own login host, own brand text present, other brand absent; screenshots
      status: NOT RUN (dry run)
S-07  (b) Arabic RTL managed sign-in: sign-up, sign-in, MFA, recovery
      mode: auto (headless browser) + manual (full Arabic walk-through)
      would: headless Chromium at 320 px: tenant sign-in page with lang=ar&ui_locales=ar -> Arabic script, dir=rtl, no horizontal scroll; screenshot; then human walk-through
      status: NOT RUN (dry run)
S-08  Token lifetimes and refresh tokens
      mode: auto + interactive
      would: describe-user-pool-client (API client and RP client): flows, scopes, token validity, EnableTokenRevocation, callback/logout URLs; interactive: observed ID/access TTL, refresh token issued, RFC 7009 revoke
      status: NOT RUN (dry run)
S-09  Global sign-out, disable, RP-initiated logout
      mode: auto + interactive
      would: interactive: refresh works -> aws admin-user-global-sign-out <clinician> -> refresh refused, userinfo refused; curl <login host>/logout?client_id&logout_uri -> 302 to tenant; human: disabled user cannot sign in
      status: NOT RUN (dry run)
S-10  Back-channel compensating control end to end
      mode: blocked on code (revoke-all, off-boarding); auto reconciliation probe
      would: aws admin-disable-user <clinician> -> list-users --filter 'status = "Disabled"' finds it -> admin-enable-user; end-to-end only when SPIKE_OFFBOARDING_READY=1
      status: NOT RUN (dry run)
S-11  Exit cost: export trial and re-link to another issuer
      mode: auto export; re-key blocked on code
      would: aws cognito-idp list-users (paginated, timed) + admin-get-user per user -> attribute set, verified channels, MFA enrolment, absence of hash/secret fields; re-link plan CSV keyed by (issuer, sub)
      status: NOT RUN (dry run)
S-12  Audit logs, quotas, sign-in burst
      mode: auto + manual review; burst opt-in
      would: aws cloudtrail lookup-events (cognito-idp, last 24 h) -> event names and request-parameter keys; get-log-delivery-configuration; service-quotas list-service-quotas cognito-idp; optional InitiateAuth burst
      status: NOT RUN (dry run)

Teardown a real run performs on exit: re-enable the clinician if S-09/S-10 disabled it; delete the raw S-11 export unless kept.
Teardown left to the approver (README §3): delete spike-only app clients, the pool(s), custom domains and certificates; budget alarm stays until the bill closes.
```

Refusals observed in the same session:
- `SPIKE_REGION=eu-west-1 … --dry-run` → `REFUSED: SPIKE_REGION must be me-south-1`, exit 2.
- A real run with missing inputs → `REFUSED — fix these inputs first (nothing was contacted)`, exit 2.
- A plain value in `SPIKE_CLIENT_SECRET_REF`, a past `SPIKE_TIME_BOX_ENDS` and a non-me-south-1 pool id are each listed as refusal reasons.
