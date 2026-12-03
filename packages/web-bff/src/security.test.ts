import { describe, expect, it } from 'vitest';
import { buildCsp, newNonce } from './security.js';

const scriptSrc = (csp: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'))!;

describe('Content-Security-Policy (R-13)', () => {
  it('scripts are nonce-based: no unsafe-inline, strict-dynamic, no eval in production', () => {
    const s = scriptSrc(buildCsp({ nonce: 'abc', dev: false, idpOrigin: '' }));
    expect(s).toBe("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(s).not.toContain('unsafe-inline');
  });
  it('allows eval only in development (Next.js dev tooling)', () => {
    expect(scriptSrc(buildCsp({ nonce: 'abc', dev: true, idpOrigin: '' }))).toContain("'unsafe-eval'");
  });
  it('locks framing, objects, base URI and form targets', () => {
    const csp = buildCsp({ nonce: 'n', dev: false, idpOrigin: 'https://idp.example.test' });
    for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self' https://idp.example.test"]) {
      expect(csp).toContain(d);
    }
  });
  it('nonces are random 128-bit base64 values', () => {
    const a = newNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(newNonce()).not.toBe(a);
  });
});

describe('ADR-0014 (E-11): HSTS', () => {
  it('is sent in production, without includeSubDomains or preload (a tenant custom domain must not bind the hospital’s other hosts)', async () => {
    const { staticSecurityHeaders } = await import('./security.js');
    const hsts = staticSecurityHeaders({ NODE_ENV: 'production' }).find((h) => h.key === 'Strict-Transport-Security');
    expect(hsts?.value).toBe('max-age=31536000');
    expect(staticSecurityHeaders({ NODE_ENV: 'development' }).some((h) => h.key === 'Strict-Transport-Security')).toBe(false);
  });
});
