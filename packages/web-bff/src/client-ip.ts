import { isIP } from 'node:net';

/**
 * R-27: the client address as recorded by the nearest trusted hop. Each trusted proxy in front of the web app appends the
 * address it saw to X-Forwarded-For, so with `hops` trusted proxies the client is the `hops`-th entry from the right;
 * anything further left was written by the browser and is never trusted. Returns undefined when it cannot be trusted.
 */
export function clientIpFromForwarded(xff: string | null | undefined, hops: number): string | undefined {
  if (!xff || !Number.isInteger(hops) || hops < 1) return undefined;
  const list = xff.split(',').map((s) => s.trim());
  const ip = list.length >= hops ? list[list.length - hops] : undefined;
  return ip && isIP(ip) ? ip : undefined;
}

/**
 * How many trusted proxies append to X-Forwarded-For in front of the web app. Required in production (there is no safe
 * default: too low trusts a browser-written address, too high keys everyone on the proxy). Outside production the Next.js
 * server is reached directly and records the socket address itself (it sets X-Forwarded-For when absent), i.e. one hop.
 */
export function ingressHops(env: Record<string, string | undefined>): number {
  const raw = env.TRUSTED_INGRESS_HOPS;
  if (raw === undefined && env.NODE_ENV !== 'production') return 1;
  const n = Number(raw);
  if (!raw || !Number.isInteger(n) || n < 1) throw new Error('TRUSTED_INGRESS_HOPS must be set to the number of trusted proxies in front of the web app (R-27)');
  return n;
}

/**
 * ADR-0014 (E-6): the public scheme the API should assume, from deployment config only. Never taken from the incoming request: behind
 * CloudFront → ALB, Next sees whatever the ALB reports, which is "http" when that hop is plain HTTP, while the public origin is https.
 */
export function forwardedProto(env: NodeJS.ProcessEnv): 'https' | 'http' {
  // Explicit config wins: `next start` always runs with NODE_ENV=production, also on local and CI hosts served over plain HTTP.
  if (env.PUBLIC_PROTO === 'https' || env.PUBLIC_PROTO === 'http') return env.PUBLIC_PROTO;
  return env.NODE_ENV === 'production' ? 'https' : 'http';
}
