/**
 * Security headers for all web surfaces (R-13).
 *
 * Scripts: a fresh nonce per request plus 'strict-dynamic' — no 'unsafe-inline' for scripts. Next.js reads the nonce
 * from the request's Content-Security-Policy header and attaches it to its own scripts (verified in the installed
 * next@16.4.6 source: server/app-render/get-script-nonce-from-header.js).
 *
 * Styles: 'unsafe-inline' remains for style attributes only, because validated tenant colour tokens are applied as
 * CSS custom properties on <html style>. Tokens are schema-validated hex values (packages/tenant-config), so no
 * tenant-controlled CSS text reaches the page.
 */
export interface CspOptions {
  nonce: string;
  dev: boolean;
  idpOrigin: string;
}

export function buildCsp({ nonce, dev, idpOrigin }: CspOptions): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    // PWA (ADR-0010): same-origin service worker and manifest only.
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    `form-action 'self'${idpOrigin ? ` ${idpOrigin}` : ''}`,
    "object-src 'none'",
  ].join('; ');
}

/** Headers that do not depend on the request; served via next.config headers(). */
export const STATIC_SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  // Camera/microphone stay disabled until telemedicine is approved; later scoped to consultation routes only.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cache-Control', value: 'no-store' },
];

/**
 * ADR-0014 (E-11): the static headers plus HSTS in production (browsers ignore HSTS over plain HTTP, so local builds are unaffected).
 * One year, host-only: no includeSubDomains/preload, because a tenant's own domain must not bind the hospital's other subdomains.
 */
export function staticSecurityHeaders(env: { NODE_ENV?: string | undefined }): { key: string; value: string }[] {
  return env.NODE_ENV === 'production' ? [...STATIC_SECURITY_HEADERS, { key: 'Strict-Transport-Security', value: 'max-age=31536000' }] : STATIC_SECURITY_HEADERS;
}

/** 128-bit random nonce, base64 (Web Crypto: works in every Next.js runtime). */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function idpOriginFromEnv(): string {
  try {
    return process.env.AUTH_ISSUER ? new URL(process.env.AUTH_ISSUER).origin : '';
  } catch {
    return '';
  }
}
