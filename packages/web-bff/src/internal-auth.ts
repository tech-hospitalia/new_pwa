import 'server-only';
import { createHash, createHmac } from 'node:crypto';

/**
 * R-14: the BFF signs every forwarded request so the API trusts X-Forwarded-Host only from the real BFF, not from any
 * process that can reach it. HMAC-SHA256 over "<ts>\n<METHOD>\n<host>\n<path?query>[\n<client IP>]"; header `x-hl-internal: <ts>.<hex>`.
 * Must stay byte-compatible with apps/api/src/http/internal-auth.ts (shared test vector).
 */
export function signInternal(secret: string, r: { ts: number; method: string; host: string; path: string; clientIp?: string }): string {
  // R-27: the client IP, when forwarded, is bound as a fifth line; without it the string is unchanged.
  const canonical = `${r.ts}\n${r.method.toUpperCase()}\n${r.host}\n${r.path}${r.clientIp ? `\n${r.clientIp}` : ''}`;
  const mac = createHmac('sha256', secret).update(canonical).digest('hex');
  return `${r.ts}.${mac}`;
}

export const EMPTY_BODY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
export const bodySha256 = (body: ArrayBuffer | null): string => (body && body.byteLength ? createHash('sha256').update(Buffer.from(body)).digest('hex') : EMPTY_BODY_SHA256);

/**
 * D-51 (8): signature v2 — `v2.<kid>.<ts>.<hex>` over "hl-v2", key id, time, method, proto, host, path+query, the body's SHA-256 and the
 * client IP (empty line when none). Byte-compatible with apps/api/src/http/internal-auth.ts (shared test vectors).
 */
export function signInternalV2(
  secret: string,
  r: { kid: string; ts: number; method: string; proto: 'http' | 'https'; host: string; path: string; bodySha256: string; clientIp?: string },
): string {
  const canonical = ['hl-v2', r.kid, String(r.ts), r.method.toUpperCase(), r.proto, r.host, r.path, r.bodySha256, r.clientIp ?? ''].join('\n');
  return `v2.${r.kid}.${r.ts}.${createHmac('sha256', secret).update(canonical).digest('hex')}`;
}

/**
 * Signs a request the BFF forwards to the API. With `INTERNAL_PROXY_KEY_ID` set it signs v2 (D-51); otherwise the original R-14 v1 form,
 * which the API accepts only during the time-boxed transition. No-op when no secret is configured (local development without signing).
 */
export function signForwarded(
  headers: { set(k: string, v: string): void },
  method: string,
  host: string,
  pathWithQuery: string,
  clientIp?: string,
  v2?: { proto: 'http' | 'https'; bodySha256: string },
): void {
  const secret = process.env.INTERNAL_PROXY_SECRET;
  const kid = process.env.INTERNAL_PROXY_KEY_ID;
  if (clientIp) headers.set('x-hl-client-ip', clientIp);
  if (!secret) return;
  const ts = Math.floor(Date.now() / 1000);
  if (kid && v2) headers.set('x-hl-internal', signInternalV2(secret, { kid, ts, method, proto: v2.proto, host, path: pathWithQuery, bodySha256: v2.bodySha256, ...(clientIp ? { clientIp } : {}) }));
  else headers.set('x-hl-internal', signInternal(secret, { ts, method, host, path: pathWithQuery, ...(clientIp ? { clientIp } : {}) }));
}
