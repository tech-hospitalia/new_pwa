import 'server-only';
import { isIP } from 'node:net';

/**
 * D-51 (6), ADR-0014 (E-3): the BFF's start-up configuration check. In production the link to the API must be https — plain http is
 * allowed only to a loopback address (local stack, sidecar), which never crosses a network; the request-signing secret must be at least
 * 32 characters; the number of trusted proxies in front of the web app must be set (R-27). Returns the names of the variables that are
 * wrong, never their values.
 */
export function bffConfigProblems(env: Record<string, string | undefined>): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  if (!safeApiUrl(env.API_INTERNAL_URL)) problems.push('API_INTERNAL_URL');
  if (!env.INTERNAL_PROXY_SECRET || env.INTERNAL_PROXY_SECRET.length < 32) problems.push('INTERNAL_PROXY_SECRET');
  // D-51 (8): the v2 key id this web app signs with (its surface's current key).
  if (!env.INTERNAL_PROXY_KEY_ID || !/^[A-Za-z0-9_-]{1,32}$/.test(env.INTERNAL_PROXY_KEY_ID)) problems.push('INTERNAL_PROXY_KEY_ID');
  const hops = Number(env.TRUSTED_INGRESS_HOPS);
  if (!env.TRUSTED_INGRESS_HOPS || !Number.isInteger(hops) || hops < 1) problems.push('TRUSTED_INGRESS_HOPS');
  return problems;
}

function safeApiUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol === 'https:') return true;
  if (u.protocol !== 'http:') return false;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  return host === 'localhost' || (isIP(host) === 4 && host.startsWith('127.')) || host === '::1';
}

/** Fails closed at start-up (CLAUDE.md §10): called from each web app's `instrumentation.ts`. */
export function assertBffConfig(env: Record<string, string | undefined>): void {
  const problems = bffConfigProblems(env);
  if (problems.length) throw new Error(`Unsafe web-app configuration (ADR-0014 E-3); fix: ${problems.join(', ')}`);
}
