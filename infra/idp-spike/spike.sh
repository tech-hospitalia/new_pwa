#!/usr/bin/env bash
# IdP spike runner — Amazon Cognito Essentials, me-south-1 (D-72; plan in infra/idp-spike/README.md).
#
# PREPARED, NOT RUN. Blocked on D-12 (staging AWS account). It creates no AWS account, pool or client: it drives the 12 spike
# items (S-01..S-12) against a pool and a staging deployment that a human has already provisioned and approved.
# Synthetic test identities only. It never reads .env files. It never prints a token, password or client secret.
#
# Usage:
#   infra/idp-spike/spike.sh --dry-run              # show the plan; no network calls, no files written
#   infra/idp-spike/spike.sh                        # automated checks; human-dependent items print MANUAL
#   infra/idp-spike/spike.sh --interactive          # also the human-assisted sign-ins (browser, MFA device)
#   infra/idp-spike/spike.sh --only S-01,S-11       # a subset
#
# Inputs (environment variables). Values marked REF are secret REFERENCES, never secret values:
#   env:NAME (read variable NAME) | file:/path (first line of a file) | aws-sm:<secret-id> (Secrets Manager, staging account)
#
# Required:
#   SPIKE_REGION                 must be exactly me-south-1 (refused otherwise)
#   SPIKE_AWS_ACCOUNT_ID         the approved staging account (D-12); the caller identity must match
#   SPIKE_APPROVAL_REF           who approved the spike and where (e.g. decision-log row); recorded in the evidence
#   SPIKE_TIME_BOX_ENDS          YYYY-MM-DD; refused after this date (UTC)
#   SPIKE_SYNTHETIC_ONLY         must be "yes": the pool holds synthetic test identities only
#   SPIKE_USER_POOL_ID           pool under test (must carry tag data=synthetic-only, like D-67 staging)
#   SPIKE_CLIENT_ID              the app client our API uses (staging AUTH_CLIENT_ID)
#   SPIKE_CLIENT_SECRET_REF      REF to that client's secret (only for SECRET_HASH in the S-05 probes)
#   SPIKE_STAGING_BASE_URL       https URL of the staging API deployment (health check)
#   SPIKE_TENANT_A_HOST          verified host of synthetic tenant A (e.g. Hospitalia Demo staging host)
#   SPIKE_TENANT_B_HOST          verified host of synthetic tenant B (Saudi demo staging host)
#   SPIKE_TENANT_A_BRAND_TEXT    text that only tenant A's sign-in page shows (e.g. its display name)
#   SPIKE_TENANT_B_BRAND_TEXT    text that only tenant B's sign-in page shows
#   SPIKE_TENANT_A_LOGIN_HOST    host on which tenant A's sign-in page is expected
#   SPIKE_TENANT_B_LOGIN_HOST    host on which tenant B's sign-in page is expected
#   SPIKE_WHITELABEL_MODEL       pool-per-tenant | shared-host | custom-ui   (S-06)
#   SPIKE_PATIENT_A_USERNAME     synthetic patient (sign-in username in the pool)
#   SPIKE_CLINICIAN_A_USERNAME   synthetic clinician with TOTP enrolled (S-04, S-09, S-10)
# Optional:
#   SPIKE_AWS_PROFILE            AWS CLI profile for the staging account
#   SPIKE_RP_CLIENT_ID           spike-only app client, callback http://localhost:8765/cb, same token settings as SPIKE_CLIENT_ID
#   SPIKE_RP_CLIENT_SECRET_REF   REF to its secret (required with SPIKE_RP_CLIENT_ID)
#   SPIKE_RP_PORT                default 8765
#   SPIKE_CONNECT_VIA_STAGING    1 = tenant hosts are not in DNS: connect them to the staging host (curl --connect-to, Chromium host rules)
#   SPIKE_MAX_ID_TOKEN_MINUTES   target ID-token lifetime, default 5 (S-08)
#   SPIKE_OFFBOARDING_READY      1 = app.revoke_user_sessions + admin off-boarding are built and deployed to staging (S-10)
#   SPIKE_ALLOW_BURST            1 = run the S-12 sign-in burst (needs the three variables below)
#   SPIKE_BURST_CLIENT_ID        spike-only client with ALLOW_USER_PASSWORD_AUTH (deleted at teardown)
#   SPIKE_BURST_CLIENT_SECRET_REF REF to its secret, if it has one
#   SPIKE_PATIENT_A_PASSWORD_REF REF to the synthetic patient's password (burst only)
#   SPIKE_BURST_N                parallel sign-ins, default 50 (set to 10x the agreed peak)
#   SPIKE_EXPORT_MAX_USERS       cap for the S-11 per-user MFA lookups, default 200
#   SPIKE_KEEP_RAW_EXPORT        1 = keep the raw S-11 export (outside the repository) for the re-import rehearsal
#
# Output: one line per item — PASS | FAIL | MANUAL | BLOCKED — and evidence in docs/test-evidence/<UTC date>-idp-spike/.
# A PASS is recorded only together with an evidence file holding the observation; otherwise it is downgraded to MANUAL.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
PROBE="$HERE/probe.mjs"
TODAY=$(date -u +%F)

DRY_RUN=0
INTERACTIVE=0
ONLY=""
while [[ $# -gt 0 ]]; do
  case $1 in
    --dry-run) DRY_RUN=1 ;;
    --interactive) INTERACTIVE=1 ;;
    --only) ONLY=${2:?--only needs a list such as S-01,S-06}; shift ;;
    -h | --help) sed -n '2,52p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

ITEMS=(S-01 S-02 S-03 S-04 S-05 S-06 S-07 S-08 S-09 S-10 S-11 S-12)
declare -A TITLE=(
  [S-01]="Essentials plan in me-south-1; every data path in-region"
  [S-02]="OIDC code + PKCE through our API (/auth/login, /callback) on two tenants"
  [S-03]="Fresh re-authentication: prompt=login + max_age=0 -> fresh auth_time"
  [S-04]="Workforce MFA (TOTP/passkey, not SMS-only) and a checkable MFA claim"
  [S-05]="Patient sign-up, OTP, recovery; no account enumeration; generic messages"
  [S-06]="(a) White-label sign-in: each tenant on its own branded host, no cross-brand"
  [S-07]="(b) Arabic RTL managed sign-in: sign-up, sign-in, MFA, recovery"
  [S-08]="Token lifetimes and refresh tokens"
  [S-09]="Global sign-out, disable, RP-initiated logout"
  [S-10]="Back-channel compensating control end to end"
  [S-11]="Exit cost: export trial and re-link to another issuer"
  [S-12]="Audit logs, quotas, sign-in burst"
)
declare -A MODE=(
  [S-01]="auto + manual (edge/TLS path)" [S-02]="auto + interactive (browser sign-in)" [S-03]="auto + interactive"
  [S-04]="auto + interactive (MFA device)" [S-05]="auto + manual (OTP inbox/phone)" [S-06]="auto (headless browser) + interactive"
  [S-07]="auto (headless browser) + manual (full Arabic walk-through)" [S-08]="auto + interactive" [S-09]="auto + interactive"
  [S-10]="blocked on code (revoke-all, off-boarding); auto reconciliation probe" [S-11]="auto export; re-key blocked on code"
  [S-12]="auto + manual review; burst opt-in"
)
declare -A PLAN=(
  [S-01]="aws cognito-idp describe-user-pool / list-user-pool-clients / describe-user-pool-client (secret stripped): UserPoolTier=ESSENTIALS, Arn region, SES SourceArn region, SnsRegion, per-client AnalyticsConfiguration empty"
  [S-02]="GET <issuer>/.well-known/openid-configuration + JWKS; curl https://<tenant>/api/v1/auth/login for A and B -> inspect the 302 (client_id, redirect_uri, S256, state, nonce, prompt, max_age); GET the authorize URL (no IdP error); interactive: Chromium sign-in, then GET /api/v1/me = 200"
  [S-03]="from S-02: prompt=login & max_age=0 sent; interactive: spike RP signs the patient in twice -> auth_time fresh (<=120 s at iat) and strictly increasing"
  [S-04]="aws cognito-idp get-user-pool-mfa-config; admin-get-user <clinician> (MFA settings only); interactive: clinician sign-in -> amr/acr in the verified ID token"
  [S-05]="pool settings (PreventUserExistenceErrors, AutoVerifiedAttributes, AccountRecoverySetting, message templates); ForgotPassword for a random @example.invalid user; SignUp with the existing synthetic username"
  [S-06]="describe-user-pool-domain for each login host (ACM cert region); headless Chromium: /api/v1/auth/login on A and B -> final host == own login host, own brand text present, other brand absent; screenshots"
  [S-07]="headless Chromium at 320 px: tenant sign-in page with lang=ar&ui_locales=ar -> Arabic script, dir=rtl, no horizontal scroll; screenshot; then human walk-through"
  [S-08]="describe-user-pool-client (API client and RP client): flows, scopes, token validity, EnableTokenRevocation, callback/logout URLs; interactive: observed ID/access TTL, refresh token issued, RFC 7009 revoke"
  [S-09]="interactive: refresh works -> aws admin-user-global-sign-out <clinician> -> refresh refused, userinfo refused; curl <login host>/logout?client_id&logout_uri -> 302 to tenant; human: disabled user cannot sign in"
  [S-10]="aws admin-disable-user <clinician> -> list-users --filter 'status = \"Disabled\"' finds it -> admin-enable-user; end-to-end only when SPIKE_OFFBOARDING_READY=1"
  [S-11]="aws cognito-idp list-users (paginated, timed) + admin-get-user per user -> attribute set, verified channels, MFA enrolment, absence of hash/secret fields; re-link plan CSV keyed by (issuer, sub)"
  [S-12]="aws cloudtrail lookup-events (cognito-idp, last 24 h) -> event names and request-parameter keys; get-log-delivery-configuration; service-quotas list-service-quotas cognito-idp; optional InitiateAuth burst"
)

selected() { [[ -z $ONLY ]] || [[ ",$ONLY," == *",$1,"* ]]; }

# ---------- inputs ----------
REQUIRED=(SPIKE_REGION SPIKE_AWS_ACCOUNT_ID SPIKE_APPROVAL_REF SPIKE_TIME_BOX_ENDS SPIKE_SYNTHETIC_ONLY SPIKE_USER_POOL_ID SPIKE_CLIENT_ID
  SPIKE_CLIENT_SECRET_REF SPIKE_STAGING_BASE_URL SPIKE_TENANT_A_HOST SPIKE_TENANT_B_HOST SPIKE_TENANT_A_BRAND_TEXT SPIKE_TENANT_B_BRAND_TEXT
  SPIKE_TENANT_A_LOGIN_HOST SPIKE_TENANT_B_LOGIN_HOST SPIKE_WHITELABEL_MODEL SPIKE_PATIENT_A_USERNAME SPIKE_CLINICIAN_A_USERNAME)
OPTIONAL=(SPIKE_AWS_PROFILE SPIKE_RP_CLIENT_ID SPIKE_RP_CLIENT_SECRET_REF SPIKE_RP_PORT SPIKE_CONNECT_VIA_STAGING SPIKE_MAX_ID_TOKEN_MINUTES
  SPIKE_OFFBOARDING_READY SPIKE_ALLOW_BURST SPIKE_BURST_CLIENT_ID SPIKE_BURST_CLIENT_SECRET_REF SPIKE_PATIENT_A_PASSWORD_REF SPIKE_BURST_N
  SPIKE_EXPORT_MAX_USERS SPIKE_KEEP_RAW_EXPORT)

PROBLEMS=()
problem() { PROBLEMS+=("$1"); }
validate_inputs() {
  local v
  for v in "${REQUIRED[@]}"; do [[ -n ${!v:-} ]] || problem "missing $v"; done
  if [[ -n ${SPIKE_REGION:-} && $SPIKE_REGION != "me-south-1" ]]; then problem "SPIKE_REGION is '$SPIKE_REGION' — this spike runs only in me-south-1 (D-67, D-72)"; fi
  if [[ -n ${SPIKE_SYNTHETIC_ONLY:-} && $SPIKE_SYNTHETIC_ONLY != "yes" ]]; then problem "SPIKE_SYNTHETIC_ONLY must be 'yes' (synthetic identities only)"; fi
  if [[ -n ${SPIKE_STAGING_BASE_URL:-} && $SPIKE_STAGING_BASE_URL != https://* ]]; then problem "SPIKE_STAGING_BASE_URL must be https"; fi
  if [[ -n ${SPIKE_AWS_ACCOUNT_ID:-} && ! $SPIKE_AWS_ACCOUNT_ID =~ ^[0-9]{12}$ ]]; then problem "SPIKE_AWS_ACCOUNT_ID must be 12 digits"; fi
  if [[ -n ${SPIKE_USER_POOL_ID:-} && $SPIKE_USER_POOL_ID != me-south-1_* ]]; then problem "SPIKE_USER_POOL_ID is not a me-south-1 pool id"; fi
  if [[ -n ${SPIKE_WHITELABEL_MODEL:-} && ! $SPIKE_WHITELABEL_MODEL =~ ^(pool-per-tenant|shared-host|custom-ui)$ ]]; then problem "SPIKE_WHITELABEL_MODEL must be pool-per-tenant, shared-host or custom-ui"; fi
  if [[ -n ${SPIKE_TIME_BOX_ENDS:-} ]]; then
    if [[ ! $SPIKE_TIME_BOX_ENDS =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then problem "SPIKE_TIME_BOX_ENDS must be YYYY-MM-DD"
    elif [[ $SPIKE_TIME_BOX_ENDS < $TODAY ]]; then problem "time box ended $SPIKE_TIME_BOX_ENDS — tear down instead of running"; fi
  fi
  for v in SPIKE_CLIENT_SECRET_REF SPIKE_RP_CLIENT_SECRET_REF SPIKE_BURST_CLIENT_SECRET_REF SPIKE_PATIENT_A_PASSWORD_REF; do
    if [[ -n ${!v:-} && ! ${!v} =~ ^(env:[A-Z_][A-Z0-9_]*|file:/.+|aws-sm:.+)$ ]]; then problem "$v must be a reference (env:NAME, file:/path or aws-sm:id), not a value"; fi
  done
  if [[ -n ${SPIKE_RP_CLIENT_ID:-} && -z ${SPIKE_RP_CLIENT_SECRET_REF:-} ]]; then problem "SPIKE_RP_CLIENT_ID needs SPIKE_RP_CLIENT_SECRET_REF"; fi
  if [[ ${SPIKE_ALLOW_BURST:-0} == 1 && ( -z ${SPIKE_BURST_CLIENT_ID:-} || -z ${SPIKE_PATIENT_A_PASSWORD_REF:-} ) ]]; then problem "SPIKE_ALLOW_BURST=1 needs SPIKE_BURST_CLIENT_ID and SPIKE_PATIENT_A_PASSWORD_REF"; fi
  return 0
}

# ---------- dry run ----------
dry_run() {
  echo "IdP spike — DRY RUN (no network calls, no AWS calls, no files written)"
  echo "Target: Amazon Cognito Essentials, region ${SPIKE_REGION:-<unset>}; evidence would go to docs/test-evidence/${TODAY}-idp-spike/"
  echo
  echo "Inputs:"
  local v
  for v in "${REQUIRED[@]}"; do
    if [[ -z ${!v:-} ]]; then printf '  %-30s MISSING\n' "$v"
    elif [[ $v == *_REF ]]; then printf '  %-30s set (reference, not resolved)\n' "$v"
    else printf '  %-30s %s\n' "$v" "${!v}"; fi
  done
  for v in "${OPTIONAL[@]}"; do [[ -n ${!v:-} ]] && printf '  %-30s set (optional)\n' "$v"; done
  echo
  if [[ ${#PROBLEMS[@]} -gt 0 ]]; then
    echo "A real run would REFUSE (exit 2):"
    printf '  - %s\n' "${PROBLEMS[@]}"
    echo
  fi
  echo "Guards a real run applies before any item: aws/jq/curl/node present; caller account == SPIKE_AWS_ACCOUNT_ID;"
  echo "pool Arn region == me-south-1; pool tag data=synthetic-only; staging /api/v1/health/ready == 200."
  echo "Mode: $([[ $INTERACTIVE == 1 ]] && echo interactive || echo 'automated (human-dependent parts -> MANUAL)')"
  echo
  local id
  for id in "${ITEMS[@]}"; do
    selected "$id" || continue
    printf '%s  %s\n      mode: %s\n      would: %s\n      status: NOT RUN (dry run)\n' "$id" "${TITLE[$id]}" "${MODE[$id]}" "${PLAN[$id]}"
  done
  echo
  echo "Teardown a real run performs on exit: re-enable the clinician if S-09/S-10 disabled it; delete the raw S-11 export unless kept."
  echo "Teardown left to the approver (README §3): delete spike-only app clients, the pool(s), custom domains and certificates; budget alarm stays until the bill closes."
}

validate_inputs
if [[ $DRY_RUN == 1 ]]; then
  # A wrong region is refused even in a dry run.
  if [[ -n ${SPIKE_REGION:-} && $SPIKE_REGION != "me-south-1" ]]; then echo "REFUSED: SPIKE_REGION must be me-south-1" >&2; exit 2; fi
  dry_run
  exit 0
fi
if [[ ${#PROBLEMS[@]} -gt 0 ]]; then
  echo "REFUSED — fix these inputs first (nothing was contacted):" >&2
  printf '  - %s\n' "${PROBLEMS[@]}" >&2
  exit 2
fi

# ---------- real run ----------
for t in aws jq curl node; do command -v "$t" >/dev/null || { echo "REFUSED: '$t' not found" >&2; exit 2; }; done
AWS=(aws --region "$SPIKE_REGION" --output json)
[[ -n ${SPIKE_AWS_PROFILE:-} ]] && AWS+=(--profile "$SPIKE_AWS_PROFILE")
POOL=$SPIKE_USER_POOL_ID
ISSUER="https://cognito-idp.${SPIKE_REGION}.amazonaws.com/${POOL}"
EVID="$REPO/docs/test-evidence/${TODAY}-idp-spike"
WORK=$(mktemp -d "${TMPDIR:-/tmp}/idp-spike.XXXXXX")
chmod 700 "$WORK"
DISABLED_MARK="$WORK/clinician-disabled" # a file, not a variable: items run in subshells

cleanup() {
  if [[ -f $DISABLED_MARK ]]; then
    "${AWS[@]}" cognito-idp admin-enable-user --user-pool-id "$POOL" --username "$SPIKE_CLINICIAN_A_USERNAME" >/dev/null 2>&1 \
      && echo "teardown: clinician re-enabled" || echo "teardown: RE-ENABLE THE CLINICIAN BY HAND" >&2
  fi
  if [[ ${SPIKE_KEEP_RAW_EXPORT:-0} == 1 && -f $WORK/s11-list-users.json ]]; then
    echo "raw S-11 export kept OUTSIDE the repository: $WORK (synthetic users; delete after the re-import rehearsal)"
  else
    rm -rf "$WORK"
  fi
}
trap cleanup EXIT

resolve_ref() {
  local ref=$1
  case $ref in
    env:*) local n=${ref#env:}; printf '%s' "${!n:?secret variable $n is empty}" ;;
    file:*) head -n1 "${ref#file:}" | tr -d '\r\n' ;;
    aws-sm:*) "${AWS[@]}" secretsmanager get-secret-value --secret-id "${ref#aws-sm:}" --query SecretString --output text ;;
    *) echo "bad reference" >&2; return 1 ;;
  esac
}

caller=$("${AWS[@]}" sts get-caller-identity --query Account --output text)
[[ $caller == "$SPIKE_AWS_ACCOUNT_ID" ]] || { echo "REFUSED: AWS caller account $caller is not the approved staging account" >&2; exit 2; }
pool_json=$("${AWS[@]}" cognito-idp describe-user-pool --user-pool-id "$POOL" | jq '.UserPool')
[[ $(jq -r '.Arn | split(":") | .[3]' <<<"$pool_json") == "me-south-1" ]] || { echo "REFUSED: pool is not in me-south-1" >&2; exit 2; }
[[ $(jq -r '.UserPoolTags.data // empty' <<<"$pool_json") == "synthetic-only" ]] || { echo "REFUSED: pool lacks tag data=synthetic-only" >&2; exit 2; }
health=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 "${SPIKE_STAGING_BASE_URL%/}/api/v1/health/ready" || true)
[[ $health == 200 ]] || { echo "REFUSED: staging API not ready (${health})" >&2; exit 2; }

mkdir -p "$EVID"
jq -n --arg approval "$SPIKE_APPROVAL_REF" --arg region "$SPIKE_REGION" --arg pool "$POOL" --arg model "$SPIKE_WHITELABEL_MODEL" \
  --arg timebox "$SPIKE_TIME_BOX_ENDS" --arg started "$(date -u +%FT%TZ)" --arg git "$(git -C "$REPO" rev-parse --short HEAD 2>/dev/null || echo none)" \
  --argjson interactive "$INTERACTIVE" \
  '{approval:$approval, region:$region, user_pool:$pool, whitelabel_model:$model, time_box_ends:$timebox, started:$started, git:$git, interactive:($interactive==1), data:"synthetic-only"}' \
  >"$EVID/run.json"
printf 'item\tstatus\ttimestamp\tnote\tevidence\n' >"$EVID/results.tsv"
jq '.' <<<"$pool_json" >"$EVID/pool.json"

record() { # id status note [evidence-file]
  local id=$1 st=$2 note=$3 ev=${4:-}
  if [[ $st == PASS && ( -z $ev || ! -s $ev ) ]]; then st=MANUAL; note="(PASS downgraded: no evidence file) $note"; fi
  printf '%-5s %-8s %s\n' "$id" "$st" "$note"
  printf '%s\t%s\t%s\t%s\t%s\n' "$id" "$st" "$(date -u +%FT%TZ)" "$note" "${ev#"$REPO"/}" >>"$EVID/results.tsv"
}
probe() { node "$PROBE" "$@"; }
verdict() { jq -r '.verdict // "FAIL"' "$1"; }
CONNECT=()
staging_host=$(sed -E 's#^https://([^/:]+).*#\1#' <<<"$SPIKE_STAGING_BASE_URL")
if [[ ${SPIKE_CONNECT_VIA_STAGING:-0} == 1 ]]; then
  CONNECT=(--connect-to "${SPIKE_TENANT_A_HOST}:443:${staging_host}:443" --connect-to "${SPIKE_TENANT_B_HOST}:443:${staging_host}:443")
  export SPIKE_HOST_RESOLVER_RULES="MAP ${SPIKE_TENANT_A_HOST} ${staging_host}, MAP ${SPIKE_TENANT_B_HOST} ${staging_host}"
fi
client_json() { "${AWS[@]}" cognito-idp describe-user-pool-client --user-pool-id "$POOL" --client-id "$1" | jq '.UserPoolClient | del(.ClientSecret)'; }

# ---------- shared interactive sessions (S-03, S-04, S-08, S-09) ----------
rp_ready() { [[ $INTERACTIVE == 1 && -n ${SPIKE_RP_CLIENT_ID:-} ]]; }
run_rp() { # label runs [global-signout-user]
  local f="$EVID/rp-$1.json"
  [[ -f $f ]] && return 0
  local extra=()
  [[ -n ${3:-} ]] && extra=(--global-signout-user "$3" --region "$SPIKE_REGION" --user-pool-id "$POOL")
  echo "--- $1: human sign-in with the synthetic $1 user (spike RP client on localhost) ---"
  SPIKE_PROBE_CLIENT_SECRET=$(resolve_ref "$SPIKE_RP_CLIENT_SECRET_REF") \
    probe rp-session --issuer "$ISSUER" --client-id "$SPIKE_RP_CLIENT_ID" --port "${SPIKE_RP_PORT:-8765}" --runs "$2" --label "$1" "${extra[@]}" >"$f" </dev/tty || true
}
rp_check() { jq -r --arg n "$2" '[.checks[]? | select(.name | startswith($n)) | .ok] | if length==0 then "none" elif any(.==false) then "false" elif all(.==true) then "true" else "null" end' "$1"; }

# ---------- items ----------
s01() {
  local f="$EVID/s01-data-paths.json" fails=()
  local clients
  clients=$("${AWS[@]}" cognito-idp list-user-pool-clients --user-pool-id "$POOL" --max-results 60 | jq -r '.UserPoolClients[].ClientId')
  local analytics=0 c
  for c in $clients; do [[ $(client_json "$c" | jq '.AnalyticsConfiguration != null') == true ]] && analytics=$((analytics + 1)); done
  jq --argjson analytics "$analytics" '{tier:.UserPoolTier, arn_region:(.Arn|split(":")|.[3]), email:.EmailConfiguration, sms:.SmsConfiguration,
      ses_region:((.EmailConfiguration.SourceArn // "")|split(":")|.[3] // null), sns_region:(.SmsConfiguration.SnsRegion // null),
      clients_with_analytics:$analytics}' <<<"$pool_json" >"$f"
  [[ $(jq -r .tier "$f") == ESSENTIALS ]] || fails+=("tier is $(jq -r .tier "$f"), not ESSENTIALS")
  local ses sns
  ses=$(jq -r '.ses_region // "cognito-default"' "$f"); sns=$(jq -r '.sns_region // "unset"' "$f")
  [[ $ses == me-south-1 || $ses == cognito-default ]] || fails+=("SES identity in $ses")
  [[ $sns == me-south-1 || $sns == unset ]] || fails+=("SMS via SNS region $sns")
  [[ $analytics == 0 ]] || fails+=("$analytics client(s) with analytics configured")
  if [[ ${#fails[@]} -gt 0 ]]; then record S-01 FAIL "off-region or wrong plan: ${fails[*]} -> record each path for M8" "$f"
  else record S-01 MANUAL "tier/SES/SMS/analytics in-region (SES=$ses, SNS=$sns); edge/TLS termination path and default-email region need a human write-up" "$f"; fi
}

s02_login() { # tenant-host -> writes s02-login-<host>.json
  local host=$1 f="$EVID/s02-login-$1.json" out code loc
  out=$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 "${CONNECT[@]}" "https://$host/api/v1/auth/login?returnTo=%2Fprofile" || echo "000 ")
  code=${out%% *}; loc=${out#* }
  if [[ $code != 302 || -z $loc ]]; then jq -n --arg c "$code" '{verdict:"FAIL", error:("login answered " + $c)}' >"$f"; return; fi
  probe inspect-authorize --location "$loc" --authorization-endpoint "$(jq -r .endpoints.authorization_endpoint "$EVID/s02-discovery.json")" \
    --client-id "$SPIKE_CLIENT_ID" --redirect-uri "https://$host/api/v1/auth/callback" >"$f" || true
  local az
  az=$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 "$loc" || echo "000 ")
  jq --arg az "$az" '. + {authorize_response:$az, authorize_error:($az|test("error="))}' "$f" >"$f.tmp" && mv "$f.tmp" "$f"
}
s02() {
  local d="$EVID/s02-discovery.json"
  probe discovery --issuer "$ISSUER" >"$d" || true
  if [[ $(verdict "$d") != PASS ]]; then record S-02 FAIL "discovery: $(jq -c '[.checks[]?|select(.ok==false)|.name] // .error' "$d")" "$d"; return; fi
  s02_login "$SPIKE_TENANT_A_HOST"; s02_login "$SPIKE_TENANT_B_HOST"
  local h bad=()
  for h in "$SPIKE_TENANT_A_HOST" "$SPIKE_TENANT_B_HOST"; do
    [[ $(verdict "$EVID/s02-login-$h.json") == PASS && $(jq -r .authorize_error "$EVID/s02-login-$h.json") == false ]] || bad+=("$h")
  done
  if [[ ${#bad[@]} -gt 0 ]]; then record S-02 FAIL "authorize redirect wrong or IdP error for: ${bad[*]}" "$EVID/s02-login-${bad[0]}.json"; return; fi
  if [[ $INTERACTIVE == 1 ]]; then
    for h in "$SPIKE_TENANT_A_HOST" "$SPIKE_TENANT_B_HOST"; do probe api-signin --origin "https://$h" >"$EVID/s02-signin-$h.json" </dev/tty || true; done
    local va vb
    va=$(verdict "$EVID/s02-signin-$SPIKE_TENANT_A_HOST.json"); vb=$(verdict "$EVID/s02-signin-$SPIKE_TENANT_B_HOST.json")
    if [[ $va == PASS && $vb == PASS ]]; then record S-02 PASS "discovery, redirects and completed sign-in on both tenants observed" "$EVID/s02-signin-$SPIKE_TENANT_B_HOST.json"
    elif [[ $va == BLOCKED || $vb == BLOCKED ]]; then record S-02 BLOCKED "browser sign-in could not run (see s02-signin-*.json)"
    else record S-02 FAIL "sign-in through our API did not complete (A=$va, B=$vb)" "$EVID/s02-signin-$SPIKE_TENANT_A_HOST.json"; fi
  else
    record S-02 MANUAL "discovery and authorize redirects pass on both tenants; completed sign-in needs --interactive" "$d"
  fi
}

s03() {
  local a="$EVID/s02-login-$SPIKE_TENANT_A_HOST.json"
  [[ -f $a ]] || { record S-03 BLOCKED "run S-02 first (authorize parameters)"; return; }
  local sent
  sent=$(jq -r '[.checks[]?|select(.name=="prompt=login" or .name=="max_age=0")|.ok]|all' "$a")
  [[ $sent == true ]] || { record S-03 FAIL "our API did not send prompt=login and max_age=0" "$a"; return; }
  if ! rp_ready; then record S-03 MANUAL "prompt=login & max_age=0 sent; auth_time freshness needs --interactive with SPIKE_RP_CLIENT_ID"; return; fi
  run_rp patient 2
  case $(rp_check "$EVID/rp-patient.json" "S-03") in
    true) record S-03 PASS "auth_time fresh and increasing on two prompt=login sign-ins; then refuse a missing auth_time (D-48 follow-up, code)" "$EVID/rp-patient.json" ;;
    false) record S-03 FAIL "auth_time missing, stale or not renewed -> D-48 protection does not hold on Cognito" "$EVID/rp-patient.json" ;;
    *) record S-03 BLOCKED "patient RP session did not produce observations (see rp-patient.json)" ;;
  esac
}

s04() {
  local f="$EVID/s04-mfa.json"
  { "${AWS[@]}" cognito-idp get-user-pool-mfa-config --user-pool-id "$POOL"
    "${AWS[@]}" cognito-idp admin-get-user --user-pool-id "$POOL" --username "$SPIKE_CLINICIAN_A_USERNAME" | jq '{UserMFASettingList, PreferredMfaSetting, UserStatus, Enabled}'
  } | jq -s '{pool_mfa:.[0], clinician:.[1]}' >"$f"
  local mfa list
  mfa=$(jq -r '.pool_mfa.MfaConfiguration' "$f"); list=$(jq -c '.clinician.UserMFASettingList // []' "$f")
  if [[ $mfa == OFF ]]; then record S-04 FAIL "pool MFA is OFF" "$f"; return; fi
  if ! jq -e 'any(.[]; .=="SOFTWARE_TOKEN_MFA" or .=="WEB_AUTHN")' <<<"$list" >/dev/null; then record S-04 FAIL "clinician has no TOTP/passkey factor ($list)" "$f"; return; fi
  if ! rp_ready; then record S-04 MANUAL "pool MFA=$mfa, clinician factors $list; amr/acr proof needs --interactive (clinician + device)" "$f"; return; fi
  run_rp clinician 1 "$SPIKE_CLINICIAN_A_USERNAME"
  case $(rp_check "$EVID/rp-clinician.json" "S-04") in
    false) record S-04 FAIL "no amr/acr in the ID token -> mitigate: separate workforce pool/app client with MFA ON + per-surface issuer/client check" "$EVID/rp-clinician.json" ;;
    true) record S-04 MANUAL "amr/acr present — map the observed values to the per-surface step-up table (D-52) before R-11 closes" "$EVID/rp-clinician.json" ;;
    *) record S-04 BLOCKED "clinician RP session did not produce observations" ;;
  esac
}

s05() {
  local f="$EVID/s05-signup-recovery.json" c
  c=$(client_json "$SPIKE_CLIENT_ID")
  jq --argjson c "$c" '{UsernameAttributes, AliasAttributes, AutoVerifiedAttributes, AccountRecoverySetting, AdminCreateUserConfig,
      VerificationMessageTemplate, SmsVerificationMessage, EmailVerificationMessage, SmsAuthenticationMessage,
      PreventUserExistenceErrors:$c.PreventUserExistenceErrors}' <<<"$pool_json" >"$f"
  local fails=()
  [[ $(jq -r .PreventUserExistenceErrors "$f") == ENABLED ]] || fails+=("PreventUserExistenceErrors not ENABLED")
  jq -e '[.AccountRecoverySetting.RecoveryMechanisms[]?.Name] | length > 0 and all(.=="verified_email" or .=="verified_phone_number")' "$f" >/dev/null \
    || fails+=("recovery not limited to verified email/phone")
  local uniq=()
  jq -e '(.UsernameAttributes // []) | length > 0' "$f" >/dev/null && uniq=(--username-is-unique)
  SPIKE_PROBE_CLIENT_SECRET=$(resolve_ref "$SPIKE_CLIENT_SECRET_REF") \
    probe enum-probe --region "$SPIKE_REGION" --client-id "$SPIKE_CLIENT_ID" --existing-username "$SPIKE_PATIENT_A_USERNAME" "${uniq[@]}" >"$EVID/s05-enumeration.json" || true
  [[ $(verdict "$EVID/s05-enumeration.json") == FAIL ]] && fails+=("enumeration: $(jq -c '[.checks[]?|select(.ok==false)|.observed.type] // .error' "$EVID/s05-enumeration.json")")
  if [[ ${#fails[@]} -gt 0 ]]; then record S-05 FAIL "${fails[*]} -> mitigate (settings, pre-sign-up trigger) or custom UI" "$f"
  else record S-05 MANUAL "settings and enumeration probes pass; OTP delivery, recovery walk-through and message wording need a human (test inbox/phone)" "$f"; fi
}

s06() {
  local h d f
  for d in "$SPIKE_TENANT_A_LOGIN_HOST" "$SPIKE_TENANT_B_LOGIN_HOST"; do
    "${AWS[@]}" cognito-idp describe-user-pool-domain --domain "$d" 2>/dev/null \
      | jq '{domain:.DomainDescription.Domain, pool:.DomainDescription.UserPoolId, cert_region:((.DomainDescription.CustomDomainConfig.CertificateArn // "")|split(":")|.[3] // null), status:.DomainDescription.Status}' \
      >"$EVID/s06-domain-$d.json" || true
  done
  for h in A B; do
    local host_var="SPIKE_TENANT_${h}_HOST" login_var="SPIKE_TENANT_${h}_LOGIN_HOST" own_var="SPIKE_TENANT_${h}_BRAND_TEXT" other
    [[ $h == A ]] && other=$SPIKE_TENANT_B_BRAND_TEXT || other=$SPIKE_TENANT_A_BRAND_TEXT
    f="$EVID/s06-brand-${!host_var}.json"
    probe brand-check --login-url "https://${!host_var}/api/v1/auth/login?returnTo=%2Fprofile" --expect-host "${!login_var}" \
      --expect-text "${!own_var}" --forbid-text "$other" --shot "$EVID/s06-${!host_var}.png" >"$f" || true
  done
  local va vb
  va=$(verdict "$EVID/s06-brand-$SPIKE_TENANT_A_HOST.json"); vb=$(verdict "$EVID/s06-brand-$SPIKE_TENANT_B_HOST.json")
  local cost
  case $SPIKE_WHITELABEL_MODEL in
    pool-per-tenant) cost="fallback cost (README S-06): multi-issuer API change + ADR, one pool/domain/us-east-1 cert per tenant" ;;
    shared-host) cost="fallback: shared platform login host — fails 'own branded host' by design; cost in README S-06" ;;
    custom-ui) cost="fallback: custom sign-in UI — threat-model change; cost in README S-06" ;;
  esac
  if [[ $va == BLOCKED || $vb == BLOCKED ]]; then record S-06 BLOCKED "headless Chromium unavailable (see s06-brand-*.json)"
  elif [[ $SPIKE_TENANT_A_LOGIN_HOST == "$SPIKE_TENANT_B_LOGIN_HOST" ]]; then record S-06 FAIL "both tenants sign in on one host ($SPIKE_TENANT_A_LOGIN_HOST); $cost" "$EVID/s06-brand-$SPIKE_TENANT_A_HOST.json"
  elif [[ $va != PASS || $vb != PASS ]]; then record S-06 FAIL "own host/brand not shown (A=$va, B=$vb); $cost" "$EVID/s06-brand-$SPIKE_TENANT_A_HOST.json"
  elif [[ -f $EVID/s02-signin-$SPIKE_TENANT_A_HOST.json && $(verdict "$EVID/s02-signin-$SPIKE_TENANT_A_HOST.json") == PASS && $(verdict "$EVID/s02-signin-$SPIKE_TENANT_B_HOST.json") == PASS ]]; then
    record S-06 PASS "each tenant's sign-in page on its own host with only its brand, and sign-in completed on both (S-02)" "$EVID/s06-brand-$SPIKE_TENANT_B_HOST.json"
  else
    record S-06 MANUAL "own host and brand observed on both; completed sign-in (S-02 --interactive) and email/SMS/error-page branding still to check" "$EVID/s06-brand-$SPIKE_TENANT_A_HOST.json"
  fi
}

s07() {
  local f="$EVID/s07-arabic-$SPIKE_TENANT_A_HOST.json"
  probe brand-check --login-url "https://$SPIKE_TENANT_A_HOST/api/v1/auth/login?returnTo=%2Fprofile" --lang ar --width 320 \
    --shot "$EVID/s07-arabic-320.png" >"$f" || true
  local v ar
  v=$(verdict "$f")
  ar=$(jq -r '[.checks[]?|select(.name=="Arabic script present in the rendered page")|.ok][0] // "unknown"' "$f")
  if [[ $v == BLOCKED ]]; then record S-07 BLOCKED "headless Chromium unavailable"
  elif [[ $ar == false ]]; then record S-07 FAIL "no Arabic in managed login with lang=ar -> fallback: custom sign-in UI (cost in README S-07); may reverse to Auth0" "$f"
  elif [[ $v == FAIL ]]; then record S-07 FAIL "Arabic present but RTL/320 px checks failed: $(jq -c '[.checks[]|select(.ok==false)|.name]' "$f")" "$f"
  else record S-07 MANUAL "Arabic RTL renders; full sign-up, sign-in, MFA, recovery and error texts at 320 px keyboard-only need the human walk-through" "$f"; fi
}

s08() {
  local f="$EVID/s08-token-settings.json"
  local api rp='null'
  api=$(client_json "$SPIKE_CLIENT_ID")
  [[ -n ${SPIKE_RP_CLIENT_ID:-} ]] && rp=$(client_json "$SPIKE_RP_CLIENT_ID")
  jq -n --argjson api "$api" --argjson rp "$rp" --arg a "https://$SPIKE_TENANT_A_HOST" --arg b "https://$SPIKE_TENANT_B_HOST" '
    def pick: {AllowedOAuthFlows, AllowedOAuthScopes, ExplicitAuthFlows, IdTokenValidity, AccessTokenValidity, RefreshTokenValidity,
               TokenValidityUnits, EnableTokenRevocation, AuthSessionValidity, CallbackURLs, LogoutURLs, AllowedOAuthFlowsUserPoolClient};
    def minutes(v; u): if u == "seconds" then v/60 elif u == "hours" then v*60 elif u == "days" then v*1440 else v end;
    {api:($api|pick), rp:(if $rp == null then null else ($rp|pick) end),
     api_id_token_minutes: minutes($api.IdTokenValidity // 60; $api.TokenValidityUnits.IdToken // "hours"),
     callbacks_ok: ([$a,$b] | map(. + "/api/v1/auth/callback") | all(. as $u | ($api.CallbackURLs // []) | index($u))),
     rp_same_token_settings: (if $rp == null then null else (($api|{IdTokenValidity,AccessTokenValidity,RefreshTokenValidity,TokenValidityUnits}) == ($rp|{IdTokenValidity,AccessTokenValidity,RefreshTokenValidity,TokenValidityUnits})) end)}' >"$f"
  local fails=()
  jq -e '.api.AllowedOAuthFlows == ["code"]' "$f" >/dev/null || fails+=("OAuth flows not exactly [code]")
  jq -e '(.api.ExplicitAuthFlows // []) | any(.=="ALLOW_USER_PASSWORD_AUTH" or .=="ALLOW_ADMIN_USER_PASSWORD_AUTH") | not' "$f" >/dev/null || fails+=("password auth flows enabled on the API client")
  jq -e '.callbacks_ok' "$f" >/dev/null || fails+=("tenant callback URLs not registered")
  jq -e '.api.EnableTokenRevocation == true' "$f" >/dev/null || fails+=("token revocation disabled")
  jq -e --argjson m "${SPIKE_MAX_ID_TOKEN_MINUTES:-5}" '.api_id_token_minutes <= $m' "$f" >/dev/null || fails+=("ID token lifetime above ${SPIKE_MAX_ID_TOKEN_MINUTES:-5} min")
  if [[ ${#fails[@]} -gt 0 ]]; then record S-08 FAIL "${fails[*]}" "$f"; return; fi
  if ! rp_ready; then record S-08 MANUAL "client settings pass; observed TTLs and refresh-token issue need --interactive" "$f"; return; fi
  run_rp patient 2
  [[ $(jq -r .rp_same_token_settings "$f") == true ]] || { record S-08 BLOCKED "spike RP client token settings differ from the API client; align them and re-run" "$f"; return; }
  local issued revoke
  issued=$(jq -r '[.sessions[]?.refresh_token_issued] | any' "$EVID/rp-patient.json")
  revoke=$(rp_check "$EVID/rp-patient.json" "S-08 refresh token can be revoked")
  if [[ $issued == false ]]; then record S-08 PASS "short ID token, no refresh token issued" "$EVID/rp-patient.json"
  elif [[ $revoke == true ]]; then record S-08 FAIL "refresh token issued although unused; IdP can revoke it -> mitigate: API revokes at the callback (code change)" "$EVID/rp-patient.json"
  else record S-08 FAIL "refresh token issued and could not be revoked -> lives for RefreshTokenValidity; review before G3" "$EVID/rp-patient.json"; fi
}

s09() {
  local f="$EVID/s09-logout.json" login_host=$SPIKE_TENANT_A_LOGIN_HOST out
  out=$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 15 \
    "https://$login_host/logout?client_id=$SPIKE_CLIENT_ID&logout_uri=https%3A%2F%2F$SPIKE_TENANT_A_HOST%2F" || echo "000 ")
  jq -n --arg r "$out" --arg want "https://$SPIKE_TENANT_A_HOST/" --slurpfile d "$EVID/s02-discovery.json" \
    '{logout_response:$r, logout_ok:($r == ("302 " + $want)), end_session_endpoint:($d[0].endpoints.end_session_endpoint // null),
      api_calls_idp_logout:false, api_note:"auth.controller.ts logout revokes the app session only (R-16 open)"}' >"$f" 2>/dev/null \
    || jq -n --arg r "$out" '{logout_response:$r, note:"run S-02 first for discovery"}' >"$f"
  [[ $(jq -r '.logout_ok // false' "$f") == true ]] || { record S-09 FAIL "IdP /logout did not redirect to the registered tenant URL ($out)" "$f"; return; }
  if ! rp_ready; then record S-09 MANUAL "IdP /logout redirect works; global sign-out/refresh and disable checks need --interactive; API does not call IdP logout (R-16, code)" "$f"; return; fi
  run_rp clinician 1 "$SPIKE_CLINICIAN_A_USERNAME"
  local gso
  gso=$(rp_check "$EVID/rp-clinician.json" "S-09")
  [[ $gso == false ]] && { record S-09 FAIL "tokens still usable after AdminUserGlobalSignOut" "$EVID/rp-clinician.json"; return; }
  "${AWS[@]}" cognito-idp admin-disable-user --user-pool-id "$POOL" --username "$SPIKE_CLINICIAN_A_USERNAME" >/dev/null
  touch "$DISABLED_MARK"
  local ans
  read -r -p "S-09: clinician disabled. Sign in as the clinician at https://$SPIKE_TENANT_A_HOST/ — was the sign-in refused, and was the IdP form shown (not a silent sign-in)? (y/n) " ans </dev/tty
  "${AWS[@]}" cognito-idp admin-enable-user --user-pool-id "$POOL" --username "$SPIKE_CLINICIAN_A_USERNAME" >/dev/null && rm -f "$DISABLED_MARK"
  jq --arg ans "$ans" '. + {human_disabled_signin_refused:$ans}' "$f" >"$f.tmp" && mv "$f.tmp" "$f"
  record S-09 MANUAL "global sign-out revokes tokens (observed); disabled sign-in human answer '$ans'; API IdP-logout (R-16) not built" "$f"
}

s10() {
  local f="$EVID/s10-reconcile-probe.json" sub
  sub=$("${AWS[@]}" cognito-idp admin-get-user --user-pool-id "$POOL" --username "$SPIKE_CLINICIAN_A_USERNAME" | jq -r '.UserAttributes[]|select(.Name=="sub")|.Value')
  "${AWS[@]}" cognito-idp admin-disable-user --user-pool-id "$POOL" --username "$SPIKE_CLINICIAN_A_USERNAME" >/dev/null
  touch "$DISABLED_MARK"
  local t0 found
  t0=$(date +%s)
  found=$("${AWS[@]}" cognito-idp list-users --user-pool-id "$POOL" --filter 'status = "Disabled"' | jq --arg s "$sub" '[.Users[].Attributes[]?|select(.Name=="sub" and .Value==$s)]|length > 0')
  "${AWS[@]}" cognito-idp admin-enable-user --user-pool-id "$POOL" --username "$SPIKE_CLINICIAN_A_USERNAME" >/dev/null && rm -f "$DISABLED_MARK"
  jq -n --argjson found "$found" --argjson secs "$(( $(date +%s) - t0 ))" '{disabled_user_listed_by_filter:$found, probe_seconds:$secs, note:"input for reconciliation option (a), brief §6.2(3)"}' >"$f"
  if [[ ${SPIKE_OFFBOARDING_READY:-0} == 1 ]]; then
    record S-10 MANUAL "reconciliation probe found disabled user=$found; run the off-boarding E2E in staging and attach its audit rows" "$f"
  else
    record S-10 BLOCKED "app.revoke_user_sessions, admin off-boarding and reconciliation job not built (brief §6.2); probe: disabled user listed=$found" "$f"
  fi
}

s11() {
  local raw="$WORK/s11-list-users.json" token="" calls=0 t0
  t0=$(date +%s)
  echo '[]' >"$raw"
  while :; do
    local page args=(cognito-idp list-users --user-pool-id "$POOL" --limit 60)
    [[ -n $token ]] && args+=(--pagination-token "$token")
    page=$("${AWS[@]}" "${args[@]}"); calls=$((calls + 1))
    jq --argjson p "$page" '. + $p.Users' "$raw" >"$raw.tmp" && mv "$raw.tmp" "$raw"
    token=$(jq -r '.PaginationToken // empty' <<<"$page")
    [[ -n $token ]] || break
  done
  local list_secs=$(( $(date +%s) - t0 )) max=${SPIKE_EXPORT_MAX_USERS:-200} mfa="$WORK/s11-mfa.jsonl" u
  : >"$mfa"
  t0=$(date +%s)
  for u in $(jq -r --argjson m "$max" '.[:$m][].Username' "$raw"); do
    "${AWS[@]}" cognito-idp admin-get-user --user-pool-id "$POOL" --username "$u" | jq -c '{Username, UserMFASettingList, keys:(keys)}' >>"$mfa"
  done
  local mfa_secs=$(( $(date +%s) - t0 ))
  jq -n --slurpfile users "$raw" --slurpfile m <(jq -s '.' "$mfa") --arg iss "$ISSUER" --argjson calls "$calls" --argjson ls "$list_secs" --argjson ms "$mfa_secs" '
    ($users[0]) as $u | ($m[0]) as $mf |
    def attr($x; $n): ([$x.Attributes[]? | select(.Name==$n) | .Value][0]);
    {issuer:$iss, users:($u|length), list_users_calls:$calls, list_users_seconds:$ls, admin_get_user_calls:($mf|length), admin_get_user_seconds:$ms,
     attribute_names:([$u[].Attributes[]?.Name] | unique),
     top_level_fields_list_users:([$u[] | keys[]] | unique), top_level_fields_admin_get_user:([$mf[].keys[]] | unique),
     secret_like_fields:([$u[] | keys[], ($mf[].keys[])] | unique | map(select(test("(?i)pass|hash|secret|seed|credential")))),
     verified_email:([$u[] | select(attr(.; "email_verified")=="true")] | length),
     verified_phone:([$u[] | select(attr(.; "phone_number_verified")=="true")] | length),
     no_verified_channel:([$u[] | select(attr(.; "email_verified")!="true" and attr(.; "phone_number_verified")!="true")] | length),
     mfa_enrolled:([$mf[] | select((.UserMFASettingList // []) | length > 0)] | length),
     not_exportable_by_design:["password hashes","TOTP secrets","passkey credentials (RP-ID bound)","remembered devices"]}' >"$EVID/s11-export-summary.json"
  { echo "old_issuer,old_subject,relink_path,mfa_reenrol"
    jq -r --slurpfile m <(jq -s '.' "$mfa") --arg iss "$ISSUER" '
      def attr($x; $n): ([$x.Attributes[]? | select(.Name==$n) | .Value][0]);
      .[] | . as $x | ($m[0] | map(select(.Username==$x.Username)) | .[0].UserMFASettingList // []) as $f |
      [$iss, attr($x; "sub"),
       (if attr($x; "email_verified")=="true" then "forced-reset-email" elif attr($x; "phone_number_verified")=="true" then "forced-reset-phone" else "support-only" end),
       (if ($f|length) > 0 then "yes" else "no" end)] | @csv' "$raw"
  } >"$EVID/s11-relink-plan.csv"
  local secretish
  secretish=$(jq -r '.secret_like_fields | length' "$EVID/s11-export-summary.json")
  record S-11 BLOCKED "export measured ($(jq -r '"\(.users) users, \(.list_users_calls) ListUsers calls in \(.list_users_seconds)s, \(.no_verified_channel) without a verified channel, \(.mfa_enrolled) need MFA re-enrolment"' "$EVID/s11-export-summary.json"); secret-like fields in output: $secretish; re-key tool + second-IdP import not built" "$EVID/s11-export-summary.json"
}

s12() {
  local f="$EVID/s12-audit-quotas.json" start
  start=$(date -u -d '-24 hours' +%FT%TZ 2>/dev/null || date -u -v-24H +%FT%TZ)
  local ct logcfg quotas
  ct=$("${AWS[@]}" cloudtrail lookup-events --lookup-attributes AttributeKey=EventSource,AttributeValue=cognito-idp.amazonaws.com --start-time "$start" --max-results 50 \
    | jq '[.Events[] | (.CloudTrailEvent | fromjson) | {eventName, eventTime, userIdentityType:.userIdentity.type, requestParameterKeys:((.requestParameters // {}) | keys)}]')
  logcfg=$( { "${AWS[@]}" cognito-idp get-log-delivery-configuration --user-pool-id "$POOL" 2>&1 || true; } | jq -Rs '.')
  quotas=$( { "${AWS[@]}" service-quotas list-service-quotas --service-code cognito-idp || echo '{"Quotas":[]}'; } | jq '[.Quotas[] | {QuotaName, Value, Adjustable}]')
  jq -n --argjson ct "$ct" --argjson log "$logcfg" --argjson q "$quotas" \
    '{cloudtrail_events:($ct|length), event_names:([$ct[].eventName]|group_by(.)|map({(.[0]):length})|add), request_parameter_keys:([$ct[].requestParameterKeys[]]|unique),
      log_delivery_configuration_raw:$log, quotas:$q}' >"$f"
  local burst=""
  if [[ ${SPIKE_ALLOW_BURST:-0} == 1 ]]; then
    local bsec=""
    [[ -n ${SPIKE_BURST_CLIENT_SECRET_REF:-} ]] && bsec=$(resolve_ref "$SPIKE_BURST_CLIENT_SECRET_REF")
    SPIKE_PROBE_CLIENT_SECRET=$bsec SPIKE_PROBE_PASSWORD=$(resolve_ref "$SPIKE_PATIENT_A_PASSWORD_REF") \
      probe burst --region "$SPIKE_REGION" --client-id "$SPIKE_BURST_CLIENT_ID" --username "$SPIKE_PATIENT_A_USERNAME" --n "${SPIKE_BURST_N:-50}" >"$EVID/s12-burst.json" || true
    burst="; burst outcomes $(jq -c '.outcomes // .error' "$EVID/s12-burst.json")"
  fi
  record S-12 MANUAL "$(jq -r '.cloudtrail_events' "$f") CloudTrail events captured; review for PHI and sign-in coverage, decide whether Plus log export is required${burst}" "$f"
}

echo "IdP spike — $(date -u +%FT%TZ) — pool $POOL ($SPIKE_REGION), model $SPIKE_WHITELABEL_MODEL, evidence ${EVID#"$REPO"/}"
for id in "${ITEMS[@]}"; do
  selected "$id" || continue
  fn="s${id#S-}"
  # S-03 and S-09 need S-02's discovery document.
  if [[ $id == S-03 || $id == S-09 ]] && [[ ! -f $EVID/s02-discovery.json ]]; then probe discovery --issuer "$ISSUER" >"$EVID/s02-discovery.json" || true; fi
  # Each item runs in a subshell with errexit active (a function called in an `||` list would silently ignore set -e).
  set +e
  (set -e; "$fn")
  rc=$?
  set -e
  [[ $rc == 0 ]] || record "$id" BLOCKED "item stopped on an error (exit $rc) — see run output; nothing is assumed passed"
done
echo
echo "Results: ${EVID#"$REPO"/}/results.tsv — every PASS has an evidence file; MANUAL items need the human steps in infra/idp-spike/README.md."
