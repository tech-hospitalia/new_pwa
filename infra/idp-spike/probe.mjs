// IdP spike helper (infra/idp-spike/README.md). Spike tooling only: never imported by the application.
// Standard OIDC/HTTP with Node built-ins (no AWS SDK, no new dependency). The optional browser checks use the repo's own
// @playwright/test. Every subcommand prints ONE JSON object on stdout: { verdict, checks: [{ name, ok, observed }], ... }.
// No token, password or client secret is ever printed; subjects are reduced to a short SHA-256 prefix.
//
// Exit codes: 0 = observed (see verdict), 3 = BLOCKED (a prerequisite is missing), 1 = error.
//
// Secrets arrive only through environment variables set by spike.sh for this one process:
//   SPIKE_PROBE_CLIENT_SECRET  client secret for the client named by --client-id
//   SPIKE_PROBE_PASSWORD       synthetic test-user password (burst only)
/* global AbortSignal */
import { execFileSync } from 'node:child_process';
import { createHash, createHmac, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as sleep } from 'node:timers/promises';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i > 0 && i + 1 < args.length ? args[i + 1] : def;
};
const flag = (name) => args.includes(`--${name}`);
const out = (o) => process.stdout.write(`${JSON.stringify(o, null, 2)}\n`);
const blocked = (reason) => {
  out({ verdict: 'BLOCKED', reason });
  process.exit(3);
};
const b64u = (b) => Buffer.from(b).toString('base64url');
const hashSub = (s) => (typeof s === 'string' ? `sha256:${createHash('sha256').update(s).digest('hex').slice(0, 12)}` : null);
const check = (name, ok, observed) => ({ name, ok, observed });
const verdictOf = (checks) => (checks.some((c) => c.ok === false) ? 'FAIL' : checks.some((c) => c.ok === null) ? 'MANUAL' : 'PASS');

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`GET ${url} -> ${r.status}`);
  return r.json();
}

async function discover(issuer) {
  const d = await getJson(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
  const jwks = await getJson(d.jwks_uri);
  return { d, jwks };
}

function decodeJwt(jwt) {
  const [h, p, s] = String(jwt).split('.');
  return { header: JSON.parse(Buffer.from(h, 'base64url')), payload: JSON.parse(Buffer.from(p, 'base64url')), input: `${h}.${p}`, sig: Buffer.from(s ?? '', 'base64url') };
}

function verifyJwt(jwt, jwks) {
  const t = decodeJwt(jwt);
  if (t.header.alg !== 'RS256') throw new Error(`unexpected alg ${t.header.alg}`);
  const jwk = jwks.keys.find((k) => k.kid === t.header.kid);
  if (!jwk) throw new Error('kid not in JWKS');
  if (!verify('RSA-SHA256', Buffer.from(t.input), createPublicKey({ key: jwk, format: 'jwk' }), t.sig)) throw new Error('bad signature');
  return t.payload;
}

const basic = (id, secret) => `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`;

async function tokenRequest(endpoint, clientId, secret, params) {
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { authorization: basic(clientId, secret), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

// ---------- discovery: S-02 ----------
async function cmdDiscovery() {
  const issuer = opt('issuer');
  const { d, jwks } = await discover(issuer);
  const has = (k, v) => Array.isArray(d[k]) && d[k].includes(v);
  const checks = [
    check('issuer equals the configured issuer exactly', d.issuer === issuer, d.issuer),
    check('response_types_supported includes code', has('response_types_supported', 'code'), d.response_types_supported),
    check('token_endpoint_auth_methods_supported includes client_secret_basic', has('token_endpoint_auth_methods_supported', 'client_secret_basic'), d.token_endpoint_auth_methods_supported),
    check('id_token signing uses RS256', has('id_token_signing_alg_values_supported', 'RS256'), d.id_token_signing_alg_values_supported),
    check('JWKS has at least one RSA key', jwks.keys?.some((k) => k.kty === 'RSA') ?? false, (jwks.keys ?? []).length),
    // Not advertised is not the same as unsupported: S256 is proven by the code exchange (rp-session), so this is informational.
    check('code_challenge_methods_supported advertised (informational)', null, d.code_challenge_methods_supported ?? 'not advertised'),
  ];
  out({
    verdict: verdictOf(checks.filter((c) => c.ok !== null)),
    checks,
    endpoints: {
      authorization_endpoint: d.authorization_endpoint,
      token_endpoint: d.token_endpoint,
      userinfo_endpoint: d.userinfo_endpoint ?? null,
      end_session_endpoint: d.end_session_endpoint ?? null,
      revocation_endpoint: d.revocation_endpoint ?? null,
    },
    advertised: {
      claims_supported: d.claims_supported ?? null,
      acr_values_supported: d.acr_values_supported ?? null,
      ui_locales_supported: d.ui_locales_supported ?? null,
      prompt_values_supported: d.prompt_values_supported ?? null,
      scopes_supported: d.scopes_supported ?? null,
    },
  });
}

// ---------- inspect-authorize: S-02/S-03 (Location header from our API's /auth/login) ----------
function cmdInspectAuthorize() {
  const loc = new URL(opt('location'));
  const expectAuthz = new URL(opt('authorization-endpoint'));
  const q = loc.searchParams;
  const checks = [
    check('redirects to the discovered authorization endpoint', `${loc.origin}${loc.pathname}` === `${expectAuthz.origin}${expectAuthz.pathname}`, `${loc.origin}${loc.pathname}`),
    check('client_id is the configured client', q.get('client_id') === opt('client-id'), q.get('client_id')),
    check('redirect_uri is this tenant host callback', q.get('redirect_uri') === opt('redirect-uri'), q.get('redirect_uri')),
    check('response_type=code', q.get('response_type') === 'code', q.get('response_type')),
    check('code_challenge_method=S256 with a challenge', q.get('code_challenge_method') === 'S256' && (q.get('code_challenge') ?? '').length >= 43, q.get('code_challenge_method')),
    check('state and nonce present', !!q.get('state') && !!q.get('nonce'), { state: !!q.get('state'), nonce: !!q.get('nonce') }),
    check('prompt=login', q.get('prompt') === 'login', q.get('prompt')),
    check('max_age=0', q.get('max_age') === '0', q.get('max_age')),
    check('scope=openid', q.get('scope') === 'openid', q.get('scope')),
    // Informational: the API sends no locale hint today, so the IdP cannot know the tenant language (S-07).
    check('lang / ui_locales sent (informational)', null, { lang: q.get('lang'), ui_locales: q.get('ui_locales') }),
  ];
  out({ verdict: verdictOf(checks.filter((c) => c.ok !== null)), authorizeHost: loc.host, checks });
}

// ---------- rp-session: S-03, S-04, S-08, S-09 (human signs in; this process is a spike-only relying party on 127.0.0.1) ----------
async function oneSignIn(d, jwks, clientId, secret, port, label, rl, extra = {}) {
  const verifier = b64u(randomBytes(32));
  const state = b64u(randomBytes(16));
  const nonce = b64u(randomBytes(16));
  const redirectUri = `http://localhost:${port}/cb`;
  const u = new URL(d.authorization_endpoint);
  const params = {
    client_id: clientId,
    response_type: 'code',
    scope: 'openid',
    redirect_uri: redirectUri,
    state,
    nonce,
    prompt: 'login',
    max_age: '0',
    code_challenge: b64u(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    ...extra,
  };
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const code = await new Promise((resolve, reject) => {
    const srv = createServer((req, res) => {
      const q = new URL(req.url ?? '/', redirectUri).searchParams;
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end('Spike callback received. You can close this tab.');
      srv.close();
      if (q.get('state') !== state) reject(new Error(`state mismatch or IdP error: ${q.get('error') ?? 'none'}`));
      else resolve(q.get('code'));
    });
    srv.listen(port, '127.0.0.1');
    const t = setTimeout(() => {
      srv.close();
      reject(new Error('no callback within 5 minutes'));
    }, 300_000);
    srv.on('close', () => clearTimeout(t));
    process.stderr.write(`\n[${label}] Open this URL in a browser and sign in with the synthetic user (it is a one-time URL):\n${u.href}\n`);
  });
  const t0 = Math.floor(Date.now() / 1000);
  const tok = await tokenRequest(d.token_endpoint, clientId, secret, { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier });
  if (tok.status !== 200 || !tok.body.id_token) throw new Error(`token endpoint ${tok.status} ${tok.body.error ?? ''}`);
  const idc = verifyJwt(tok.body.id_token, jwks);
  if (idc.nonce !== nonce) throw new Error('nonce mismatch');
  if (idc.iss !== d.issuer) throw new Error('iss mismatch');
  if (![idc.aud].flat().includes(clientId)) throw new Error('aud mismatch');
  let ac = null;
  try {
    ac = decodeJwt(tok.body.access_token).payload;
  } catch {
    /* opaque access token */
  }
  let humanSawPasswordForm = null;
  if (rl) humanSawPasswordForm = (await rl.question(`[${label}] Did the IdP ask for the password again (y/n)? `)).trim().toLowerCase().startsWith('y');
  return {
    tokens: tok.body,
    summary: {
      label,
      sub: hashSub(idc.sub),
      id_token_claim_names: Object.keys(idc).sort(),
      auth_time: idc.auth_time ?? null,
      iat: idc.iat,
      auth_time_age_at_iat_s: typeof idc.auth_time === 'number' ? idc.iat - idc.auth_time : null,
      id_token_ttl_s: idc.exp - idc.iat,
      access_token_ttl_s: ac ? ac.exp - ac.iat : null,
      amr: idc.amr ?? null,
      acr: idc.acr ?? null,
      groups_claim_present: 'cognito:groups' in idc,
      refresh_token_issued: typeof tok.body.refresh_token === 'string',
      token_received_at: t0,
      human_saw_password_form: humanSawPasswordForm,
    },
  };
}

async function cmdRpSession() {
  const issuer = opt('issuer');
  const clientId = opt('client-id');
  const secret = process.env.SPIKE_PROBE_CLIENT_SECRET;
  if (!secret) blocked('SPIKE_PROBE_CLIENT_SECRET not set for the spike RP client');
  const port = Number(opt('port', '8765'));
  const runs = Number(opt('runs', '2'));
  const signoutUser = opt('global-signout-user');
  const { d, jwks } = await discover(issuer);
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const results = [];
  let last = null;
  try {
    for (let i = 1; i <= runs; i++) {
      last = await oneSignIn(d, jwks, clientId, secret, port, `${opt('label', 'user')} sign-in ${i}/${runs}`, rl);
      results.push(last.summary);
    }
    const checks = [];
    const fresh = results.every((r) => r.auth_time_age_at_iat_s !== null && r.auth_time_age_at_iat_s >= 0 && r.auth_time_age_at_iat_s <= 120);
    checks.push(check('S-03 every ID token carries auth_time within 2 min of issue', fresh, results.map((r) => r.auth_time_age_at_iat_s)));
    if (results.length > 1) {
      const increasing = results.every((r, i) => i === 0 || (r.auth_time ?? 0) > (results[i - 1].auth_time ?? 0));
      checks.push(check('S-03 auth_time increases on each prompt=login sign-in (new authentication)', increasing, results.map((r) => r.auth_time)));
    }
    checks.push(check('S-04 amr or acr present in the ID token', results.some((r) => r.amr !== null || r.acr !== null), results.map((r) => ({ amr: r.amr, acr: r.acr }))));
    checks.push(check('S-08 observed ID-token lifetime (s)', null, results.map((r) => r.id_token_ttl_s)));
    checks.push(check('S-08 refresh token issued although scope=openid only', null, results.map((r) => r.refresh_token_issued)));

    // S-09: revocation behaviour, observed with the last session's tokens (held in memory only).
    const rt = last?.tokens.refresh_token;
    if (rt) {
      const before = await tokenRequest(d.token_endpoint, clientId, secret, { grant_type: 'refresh_token', refresh_token: rt });
      checks.push(check('S-09 refresh works before sign-out (baseline)', before.status === 200, before.status));
      if (signoutUser) {
        execFileSync('aws', ['cognito-idp', 'admin-user-global-sign-out', '--region', opt('region'), '--user-pool-id', opt('user-pool-id'), '--username', signoutUser], { stdio: ['ignore', 'ignore', 'inherit'] });
        await sleep(5_000);
        const after = await tokenRequest(d.token_endpoint, clientId, secret, { grant_type: 'refresh_token', refresh_token: rt });
        checks.push(check('S-09 refresh refused after AdminUserGlobalSignOut', after.status !== 200, { status: after.status, error: after.body.error ?? null }));
        if (d.userinfo_endpoint && last.tokens.access_token) {
          const ui = await fetch(d.userinfo_endpoint, { headers: { authorization: `Bearer ${last.tokens.access_token}` }, signal: AbortSignal.timeout(10_000) });
          checks.push(check('S-09 userinfo refuses the old access token after global sign-out', ui.status === 401 || ui.status === 400, ui.status));
        }
      }
      // RFC 7009 revocation (Cognito path /oauth2/revoke; not advertised in discovery as far as known — observed here).
      const revokeUrl = d.revocation_endpoint ?? `${new URL(d.token_endpoint).origin}/oauth2/revoke`;
      const rv = await fetch(revokeUrl, {
        method: 'POST',
        headers: { authorization: basic(clientId, secret), 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: rt, token_type_hint: 'refresh_token' }),
        signal: AbortSignal.timeout(10_000),
      });
      checks.push(check('S-08 refresh token can be revoked by the RP (RFC 7009)', rv.status === 200, { endpoint: new URL(revokeUrl).pathname, status: rv.status }));
    }
    out({ verdict: verdictOf(checks), sessions: results, checks });
  } finally {
    rl.close();
  }
}

// ---------- enum-probe: S-05 (unauthenticated Cognito user-pool JSON API over HTTPS; spike only, never in the application) ----------
async function cognitoCall(region, target, body) {
  const r = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityProviderService.${target}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, type: j.__type ?? null, delivery: j.CodeDeliveryDetails ? { medium: j.CodeDeliveryDetails.DeliveryMedium } : null };
}

async function cmdEnumProbe() {
  const region = opt('region');
  const clientId = opt('client-id');
  const secret = process.env.SPIKE_PROBE_CLIENT_SECRET;
  if (!secret) blocked('SPIKE_PROBE_CLIENT_SECRET not set');
  const sh = (u) => createHmac('sha256', secret).update(u + clientId).digest('base64');
  const ghost = `spike-ghost-${randomUUID()}@example.invalid`;
  const forgot = await cognitoCall(region, 'ForgotPassword', { ClientId: clientId, SecretHash: sh(ghost), Username: ghost });
  const checks = [check('ForgotPassword for a non-existent user does not reveal non-existence', forgot.type === null || !/UserNotFound/.test(forgot.type), forgot)];
  const existing = opt('existing-username');
  if (existing && flag('username-is-unique')) {
    const pw = `Sp1ke!${b64u(randomBytes(18))}`;
    const su = await cognitoCall(region, 'SignUp', { ClientId: clientId, SecretHash: sh(existing), Username: existing, Password: pw });
    checks.push(check('SignUp with an existing synthetic username does not reveal the account', su.type === null || !/UsernameExists|AliasExists/.test(su.type), su));
  } else {
    checks.push(check('SignUp duplicate probe skipped (username not a unique attribute or not given)', null, null));
  }
  out({ verdict: verdictOf(checks), checks });
}

// ---------- burst: S-12 (opt-in; spike-only client with USER_PASSWORD_AUTH, deleted at teardown) ----------
async function cmdBurst() {
  const region = opt('region');
  const clientId = opt('client-id');
  const user = opt('username');
  const n = Number(opt('n', '50'));
  const secret = process.env.SPIKE_PROBE_CLIENT_SECRET;
  const pw = process.env.SPIKE_PROBE_PASSWORD;
  if (!pw) blocked('SPIKE_PROBE_PASSWORD not set');
  const params = { USERNAME: user, PASSWORD: pw };
  if (secret) params.SECRET_HASH = createHmac('sha256', secret).update(user + clientId).digest('base64');
  const t0 = Date.now();
  const rs = await Promise.all(Array.from({ length: n }, () => cognitoCall(region, 'InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', ClientId: clientId, AuthParameters: params }).catch((e) => ({ status: 0, type: e.name }))));
  const tally = {};
  for (const r of rs) tally[`${r.status} ${r.type ?? 'ok'}`] = (tally[`${r.status} ${r.type ?? 'ok'}`] ?? 0) + 1;
  out({ verdict: 'MANUAL', requests: n, elapsed_ms: Date.now() - t0, outcomes: tally, note: 'Throttling outcomes are observations for the quota write-up; tokens were discarded unread.' });
}

// ---------- browser: S-02 (api-signin), S-06/S-07 (brand-check) ----------
async function launch(width, headed, lang) {
  let chromium;
  try {
    ({ chromium } = await import('@playwright/test'));
  } catch {
    blocked('@playwright/test not resolvable — run pnpm install at the repo root');
  }
  const hostRules = process.env.SPIKE_HOST_RESOLVER_RULES;
  let browser;
  try {
    browser = await chromium.launch({ headless: !headed, args: hostRules ? [`--host-resolver-rules=${hostRules}`] : [] });
  } catch (e) {
    blocked(`Chromium could not start (${e.message.split('\n')[0]}) — pnpm exec playwright install chromium; headed runs need a display`);
  }
  const ctx = await browser.newContext({ viewport: { width, height: 800 }, locale: lang === 'ar' ? 'ar' : 'en-US' });
  return { browser, page: await ctx.newPage() };
}

async function cmdBrandCheck() {
  const loginUrl = new URL(opt('login-url'));
  const width = Number(opt('width', '390'));
  const lang = opt('lang');
  const { browser, page } = await launch(width, false, lang);
  try {
    await page.goto(loginUrl.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForURL((u) => u.host !== loginUrl.host, { timeout: 30_000 });
    if (lang) {
      const u = new URL(page.url());
      u.searchParams.set('lang', lang);
      u.searchParams.set('ui_locales', lang);
      await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    }
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
    const final = new URL(page.url());
    const text = await page.locator('body').innerText();
    const dom = await page.evaluate(() => ({
      lang: document.documentElement.lang || null,
      dir: document.documentElement.dir || window.getComputedStyle(document.body).direction,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }));
    await page.screenshot({ path: opt('shot'), fullPage: true });
    const checks = [check('no IdP error in the URL', !final.searchParams.has('error') && !/\/error\b/.test(final.pathname), `${final.host}${final.pathname}`)];
    if (opt('expect-host')) checks.push(check('sign-in page served on this tenant\'s own login host', final.host === opt('expect-host'), final.host));
    if (opt('expect-text')) checks.push(check('this tenant\'s brand text visible', text.includes(opt('expect-text')), text.includes(opt('expect-text'))));
    if (opt('forbid-text')) checks.push(check('the other tenant\'s brand text absent', !text.includes(opt('forbid-text')), !text.includes(opt('forbid-text'))));
    if (lang === 'ar') {
      checks.push(check('Arabic script present in the rendered page', /[؀-ۿ]/.test(text), /[؀-ۿ]/.test(text)));
      checks.push(check('document direction is rtl', dom.dir === 'rtl', dom));
      checks.push(check(`no horizontal scroll at ${width}px`, !dom.overflow, dom.overflow));
      // Static rendering only: sign-up, MFA, recovery, error texts and keyboard use need a human (S-07 MANUAL part).
      checks.push(check('full Arabic flow (sign-up, MFA, recovery, errors, keyboard)', null, 'human walk-through required'));
    }
    out({ verdict: verdictOf(checks), finalHost: final.host, dom, checks });
  } finally {
    await browser.close();
  }
}

async function cmdApiSignin() {
  const origin = new URL(opt('origin'));
  const { browser, page } = await launch(390, true, undefined);
  try {
    await page.goto(`${origin.origin}/api/v1/auth/login?returnTo=%2Fprofile`, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    process.stderr.write(`\n[${origin.host}] Sign in with the synthetic user in the opened browser window (5 minutes)...\n`);
    await page.waitForURL((u) => u.host === origin.host && !u.pathname.startsWith('/api/v1/auth/'), { timeout: 300_000 });
    const r = await page.request.get(`${origin.origin}/api/v1/me`, { headers: { 'cache-control': 'no-store' } });
    const body = r.ok() ? await r.json() : null;
    const checks = [
      check('returned to the tenant host after the IdP', true, origin.host),
      check('/api/v1/me answers 200 with a session (code + PKCE completed by our API)', r.status() === 200 && !!body?.user?.id, r.status()),
      check('roles come from this tenant\'s memberships', Array.isArray(body?.user?.roles), body?.user?.roles ?? null),
    ];
    out({ verdict: verdictOf(checks), checks });
  } finally {
    await browser.close();
  }
}

const commands = { discovery: cmdDiscovery, 'inspect-authorize': cmdInspectAuthorize, 'rp-session': cmdRpSession, 'enum-probe': cmdEnumProbe, burst: cmdBurst, 'brand-check': cmdBrandCheck, 'api-signin': cmdApiSignin };
if (!commands[cmd]) {
  process.stderr.write(`usage: node probe.mjs <${Object.keys(commands).join('|')}> [--options]\n`);
  process.exit(1);
}
try {
  await commands[cmd]();
} catch (e) {
  out({ verdict: 'FAIL', error: String(e?.message ?? e).slice(0, 300) });
  process.exit(1);
}
