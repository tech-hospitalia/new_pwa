# ADR-0003: OIDC identity and server-side sessions

- Status: accepted for dev; production IdP pending (V-02) · Owner: security architect
- Decision:
  - The API acts as the OIDC relying party (authorization code + PKCE S256, `openid-client` 6.9.1). Browser never sees tokens.
  - Local isolated IdP: `oidc-provider` 9.15.1 in `infra/dev-idp` with a fixed synthetic account allowlist; refuses to start in production.
  - Auth requests (state, nonce, PKCE verifier, return path) are stored server-side, tenant-scoped, single-use, 10-minute expiry.
  - Sessions: random 256-bit token in a host-only HttpOnly SameSite=Lax cookie (`__Host-` prefix + Secure in production);
    only SHA-256 hash stored; row bound to tenant and user; idle 30 min / absolute 12 h (proposed, pending agreement); revocable.
  - Users are global identities (issuer, subject); authorization comes only from tenant memberships.
- Gaps: workforce MFA and revocation must be verified on the production IdP before provider/admin pilot (R-11).
