// Local isolated OIDC provider for development and automated tests ONLY.
// - Refuses to start when NODE_ENV=production.
// - Only the synthetic accounts below can sign in. The built-in dev login form does not check passwords:
//   this is acceptable only because the IdP is local, synthetic and non-production (risk R-05, R-11).
import Provider from 'oidc-provider';

if (process.env.NODE_ENV === 'production') {
  console.error('dev-idp: refusing to start with NODE_ENV=production');
  process.exit(1);
}

const PORT = Number(process.env.DEV_IDP_PORT ?? 4010);
const ISSUER = process.env.AUTH_ISSUER ?? `http://127.0.0.1:${PORT}`;
const CLIENT_ID = process.env.AUTH_CLIENT_ID ?? 'hl-api-dev';
const CLIENT_SECRET = process.env.AUTH_CLIENT_SECRET;
if (!CLIENT_SECRET || CLIENT_SECRET.length < 16) {
  console.error('dev-idp: AUTH_CLIENT_SECRET missing or too short');
  process.exit(1);
}

// Synthetic identities (no real people). The login handle is the opaque OIDC subject.
const ACCOUNTS = new Set(['syn-patient-a', 'syn-patient-a2', 'syn-patient-b', 'syn-provider-a', 'syn-admin-a', 'syn-admin-b', 'syn-patient-c', 'syn-supervisor-a']);

// Registered redirect URIs: one per verified tenant domain in local seed data.
const TENANT_HOSTS = (process.env.DEV_IDP_TENANT_ORIGINS ??
  [
    'http://hospitalia.localhost:3000',
    'http://saudi-demo.localhost:3000',
    'http://provider.hospitalia.localhost:3001',
    'http://provider.saudi-demo.localhost:3001',
    'http://admin.hospitalia.localhost:3002',
    'http://admin.saudi-demo.localhost:3002',
  ].join(',')).split(',');

const provider = new Provider(ISSUER, {
  clients: [
    {
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uris: TENANT_HOSTS.map((o) => `${o}/api/v1/auth/callback`),
      post_logout_redirect_uris: TENANT_HOSTS.map((o) => `${o}/`),
      response_types: ['code'],
      grant_types: ['authorization_code'],
      token_endpoint_auth_method: 'client_secret_basic',
    },
  ],
  pkce: { required: () => true },
  scopes: ['openid'],
  claims: { openid: ['sub'] },
  ttl: { AccessToken: 600, IdToken: 600, Session: 3600, Interaction: 600, Grant: 3600, AuthorizationCode: 60 },
  features: { devInteractions: { enabled: true }, rpInitiatedLogout: { enabled: true } },
  async findAccount(_ctx, id) {
    const sub = String(id);
    if (!ACCOUNTS.has(sub)) return undefined;
    return { accountId: sub, async claims() { return { sub }; } };
  },
});
provider.proxy = false;

provider.listen(PORT, '127.0.0.1', () => {
  console.log(`dev-idp listening at ${ISSUER} (synthetic accounts only)`);
});
