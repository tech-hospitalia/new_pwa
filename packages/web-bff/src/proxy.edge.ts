import { NextResponse, type NextRequest } from 'next/server';
import { buildCsp, idpOriginFromEnv, newNonce } from './security.js';

/**
 * Next.js `proxy` (the Next 16 successor of middleware): issues a per-request CSP nonce. The policy is set on the
 * request (so Next.js stamps the nonce on its scripts) and on the response (so the browser enforces it).
 */
export function cspProxy(request: NextRequest): NextResponse {
  const nonce = newNonce();
  const csp = buildCsp({ nonce, dev: process.env.NODE_ENV === 'development', idpOrigin: idpOriginFromEnv() });
  const headers = new Headers(request.headers);
  headers.set('content-security-policy', csp);
  headers.set('x-nonce', nonce);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('Content-Security-Policy', csp);
  return res;
}

/** Skip static assets; everything else (pages and the BFF API proxy) gets the policy. */
export const cspProxyMatcher = ['/((?!_next/static|_next/image|favicon.ico).*)'];
