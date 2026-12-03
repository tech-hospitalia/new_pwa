import * as client from 'openid-client';
import type { Env } from '../../config/env.js';
import { ApiError } from '../../http/errors.js';
import { errorFields, log } from '../../http/log.js';

/** Lazily discovers the IdP; if unreachable, auth endpoints fail closed with 503 and retry discovery next time. */
export class OidcService {
  private config: client.Configuration | null = null;
  private pending: Promise<client.Configuration> | null = null;

  constructor(private readonly env: Env) {}

  async get(): Promise<client.Configuration> {
    if (this.config) return this.config;
    this.pending ??= (async () => {
      const insecureDev = this.env.NODE_ENV !== 'production' && this.env.AUTH_ISSUER.startsWith('http://');
      const cfg = await client.discovery(
        new URL(this.env.AUTH_ISSUER),
        this.env.AUTH_CLIENT_ID,
        this.env.AUTH_CLIENT_SECRET,
        client.ClientSecretBasic(this.env.AUTH_CLIENT_SECRET),
        insecureDev ? { execute: [client.allowInsecureRequests], timeout: 5 } : { timeout: 5 },
      );
      this.config = cfg;
      return cfg;
    })();
    try {
      return await this.pending;
    } catch (e) {
      log('warn', 'oidc_discovery_failed', errorFields(e));
      throw new ApiError('FEATURE_DISABLED');
    } finally {
      this.pending = null;
    }
  }

  async authorizationUrl(redirectUri: string) {
    const cfg = await this.get();
    const codeVerifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const url = client.buildAuthorizationUrl(cfg, {
      redirect_uri: redirectUri,
      scope: 'openid',
      // Always re-authenticate: on shared clinical devices an IdP SSO session must never silently sign in
      // the next person after app sign-out (AT15 finding, 2026-11-28).
      prompt: 'login',
      // V-02: max_age=0 also demands a fresh authentication and obliges a conforming IdP to report auth_time in the ID token.
      max_age: '0',
      code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: 'S256',
      state,
      nonce,
    });
    return { url, codeVerifier, state, nonce };
  }

  async exchange(currentUrl: URL, checks: { codeVerifier: string; state: string; nonce: string }) {
    const cfg = await this.get();
    const tokens = await client.authorizationCodeGrant(cfg, currentUrl, {
      pkceCodeVerifier: checks.codeVerifier,
      expectedState: checks.state,
      expectedNonce: checks.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims?.sub || !claims.iss) throw new ApiError('UNAUTHENTICATED');
    return { issuer: claims.iss, subject: claims.sub, authTime: claims.auth_time as unknown };
  }
}
