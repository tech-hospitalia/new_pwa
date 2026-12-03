import { createHmac, timingSafeEqual } from 'node:crypto';

/** Accepted clock skew between BFF and API for signed internal requests. */
export const INTERNAL_MAX_SKEW_S = 60;

/** R-27: a forwarded client IP is bound as a fifth line; without one the string is the original R-14 form. */
export function canonicalInternal(r: { ts: number; method: string; host: string; path: string; clientIp?: string | undefined }): string {
  return `${r.ts}\n${r.method.toUpperCase()}\n${r.host}\n${r.path}${r.clientIp ? `\n${r.clientIp}` : ''}`;
}

/** R-14: verifies `x-hl-internal: <ts>.<hex>` from the BFF (HMAC-SHA256, timing-safe, ±60 s). */
export function verifyInternal(secret: string, header: string | undefined, r: { method: string; host: string; path: string; clientIp?: string | undefined }, nowMs: number): boolean {
  const m = /^(\d{9,11})\.([0-9a-f]{64})$/.exec(header ?? '');
  if (!m) return false;
  const ts = Number(m[1]);
  if (Math.abs(nowMs / 1000 - ts) > INTERNAL_MAX_SKEW_S) return false;
  const expected = createHmac('sha256', secret).update(canonicalInternal({ ts, ...r })).digest();
  const given = Buffer.from(m[2]!, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export type InternalSurface = 'patient' | 'provider' | 'admin';
export type InternalKeys = ReadonlyMap<string, { surface: InternalSurface; secret: string }>;
const SURFACES = new Set(['patient', 'provider', 'admin']);
export const EMPTY_BODY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

/**
 * D-51 (8): `INTERNAL_PROXY_KEYS` = `kid=surface:secret[,kid=surface:secret…]`. Several keys may be live at once (current and previous,
 * for rotation); each belongs to one surface, so the patient BFF's key cannot speak for the admin host. Malformed input throws (fail closed).
 */
export function parseInternalKeys(raw: string): InternalKeys {
  const keys = new Map<string, { surface: InternalSurface; secret: string }>();
  for (const entry of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const eq = entry.indexOf('=');
    const colon = entry.indexOf(':', eq + 1);
    const kid = entry.slice(0, eq);
    const surface = entry.slice(eq + 1, colon);
    const secret = entry.slice(colon + 1);
    if (eq < 1 || colon < 0 || !/^[A-Za-z0-9_-]{1,32}$/.test(kid) || !SURFACES.has(surface) || secret.length < 32 || keys.has(kid)) {
      throw new Error('INTERNAL_PROXY_KEYS: each entry must be kid=surface:secret with a known surface and a secret of at least 32 characters');
    }
    keys.set(kid, { surface: surface as InternalSurface, secret });
  }
  return keys;
}

/** D-51 (8): the v2 canonical string. Version and key id first; proto and the body's SHA-256 are bound; the client-IP line may be empty. */
export function canonicalInternalV2(r: { kid: string; ts: number; method: string; proto: string; host: string; path: string; bodySha256: string; clientIp?: string | undefined }): string {
  return ['hl-v2', r.kid, String(r.ts), r.method.toUpperCase(), r.proto, r.host, r.path, r.bodySha256, r.clientIp ?? ''].join('\n');
}

/**
 * D-51 (8): verifies `x-hl-internal: v2.<kid>.<ts>.<hex>` against the request as the API received it (its own body hash). Returns the key's
 * id and surface, or null. Timing-safe, ±60 s.
 */
export function verifyInternalV2(
  keys: InternalKeys,
  header: string | undefined,
  r: { method: string; proto: string; host: string; path: string; bodySha256: string; clientIp?: string | undefined },
  nowMs: number,
): { kid: string; surface: InternalSurface } | null {
  const m = /^v2\.([A-Za-z0-9_-]{1,32})\.(\d{9,11})\.([0-9a-f]{64})$/.exec(header ?? '');
  if (!m) return null;
  const key = keys.get(m[1]!);
  if (!key) return null;
  const ts = Number(m[2]);
  if (Math.abs(nowMs / 1000 - ts) > INTERNAL_MAX_SKEW_S) return null;
  const expected = createHmac('sha256', key.secret).update(canonicalInternalV2({ kid: m[1]!, ts, ...r })).digest();
  const given = Buffer.from(m[3]!, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected) ? { kid: m[1]!, surface: key.surface } : null;
}
