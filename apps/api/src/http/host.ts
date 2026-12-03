/**
 * Determines the public hostname of a request (CLAUDE.md §4). Forwarded headers are honoured ONLY when the TCP peer
 * is a configured trusted proxy; from anyone else their presence is rejected rather than ignored, so a spoofing
 * attempt is visible. The result is only a candidate — the tenant comes from the verified-domain table.
 */
import { isIP } from 'node:net';
import { verifyInternal, verifyInternalV2, type InternalKeys, type InternalSurface } from './internal-auth.js';
import { trustedPeers } from './trusted-peers.js';

/**
 * R-14 / D-51 (8): when signing is configured, forwarded headers also need the BFF's signature. v2 (`keys`) binds the proto and the body's
 * SHA-256 as the API received it and names the key's surface; v1 (`secret`) is checked only while it is still accepted.
 */
export interface InternalCheck {
  secret?: string | undefined;
  keys?: InternalKeys | undefined;
  method: string;
  path: string;
  now: number;
  bodySha256?: string;
}

export type HostResult =
  | { ok: true; hostname: string; proto: 'http' | 'https'; viaProxy: boolean; clientIp?: string; keySurface?: InternalSurface }
  | { ok: false; reason: 'missing_host' | 'malformed_host' | 'untrusted_forwarded' | 'conflicting_forwarded' };

const HOST_RE = /^(?<name>[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*)\.?(?::(?<port>\d{1,5}))?$/;

export function normaliseHost(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v.length > 260) return null;
  const m = HOST_RE.exec(v);
  return m?.groups?.name ?? null;
}

function single(h: string | string[] | undefined): string | undefined | 'MULTI' {
  if (Array.isArray(h)) return h.length === 1 ? h[0] : 'MULTI';
  if (h !== undefined && h.includes(',')) return 'MULTI';
  return h;
}

export function resolveRequestHost(
  headers: Record<string, string | string[] | undefined>,
  peerAddress: string | undefined,
  trustedProxies: readonly string[],
  socketEncrypted: boolean,
  internal?: InternalCheck,
): HostResult {
  const fwdHost = single(headers['x-forwarded-host']);
  const fwdProto = single(headers['x-forwarded-proto']);
  const hasForwarded = fwdHost !== undefined || fwdProto !== undefined || headers['forwarded'] !== undefined;
  const ipTrusted = trustedPeers(trustedProxies)(peerAddress);
  const sig = single(headers['x-hl-internal']);
  // R-27: the client IP the BFF saw, bound into its signature. Ignored unless the request is trusted and signed.
  const fwdClient = single(headers['x-hl-client-ip']);
  if (fwdClient === 'MULTI') return { ok: false, reason: 'conflicting_forwarded' };
  let keySurface: InternalSurface | undefined;
  let signed = !internal;
  if (internal && typeof fwdHost === 'string' && typeof sig === 'string') {
    if (sig.startsWith('v2.') && internal.keys) {
      const v = verifyInternalV2(
        internal.keys,
        sig,
        { method: internal.method, proto: typeof fwdProto === 'string' ? fwdProto : '', host: fwdHost, path: internal.path, bodySha256: internal.bodySha256 ?? '', clientIp: fwdClient },
        internal.now,
      );
      if (v) {
        signed = true;
        keySurface = v.surface;
      }
    } else if (internal.secret) {
      signed = verifyInternal(internal.secret, sig, { method: internal.method, host: fwdHost, path: internal.path, clientIp: fwdClient }, internal.now);
    }
  }
  const trusted = ipTrusted && signed;

  if (hasForwarded && !trusted) return { ok: false, reason: 'untrusted_forwarded' };
  if (fwdHost === 'MULTI' || fwdProto === 'MULTI') return { ok: false, reason: 'conflicting_forwarded' };
  // RFC 7239 Forwarded is not supported; reject rather than risk mismatched interpretation.
  if (headers['forwarded'] !== undefined) return { ok: false, reason: 'conflicting_forwarded' };

  const rawHost = trusted && fwdHost ? fwdHost : single(headers['host']);
  if (rawHost === undefined) return { ok: false, reason: 'missing_host' };
  if (rawHost === 'MULTI') return { ok: false, reason: 'conflicting_forwarded' };
  const hostname = normaliseHost(rawHost);
  if (!hostname) return { ok: false, reason: 'malformed_host' };

  let proto: 'http' | 'https' = socketEncrypted ? 'https' : 'http';
  if (trusted && fwdProto) {
    if (fwdProto !== 'http' && fwdProto !== 'https') return { ok: false, reason: 'conflicting_forwarded' };
    proto = fwdProto;
  }
  const clientIp = trusted && fwdClient && isIP(fwdClient) ? fwdClient : undefined;
  return { ok: true, hostname, proto, viaProxy: trusted && fwdHost !== undefined, ...(clientIp ? { clientIp } : {}), ...(keySurface ? { keySurface } : {}) };
}
