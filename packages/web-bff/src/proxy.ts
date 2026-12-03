import 'server-only';
import { clientIpFromForwarded, forwardedProto, ingressHops } from './client-ip.js';
import { bodySha256, signForwarded } from './internal-auth.js';

/**
 * Same-origin BFF proxy factory: browser → https://<tenant-host>/api/v1/* → internal API. Keeps the session cookie
 * host-only on each tenant/surface domain. Only allowlisted headers cross in either direction; redirects are passed
 * through untouched (never followed) so OIDC and logout behave exactly as the API decides.
 */
const REQ_HEADERS = ['cookie', 'content-type', 'x-csrf-token', 'idempotency-key', 'origin', 'accept', 'accept-language'];
const RES_HEADERS = ['content-type', 'content-disposition', 'location', 'cache-control', 'clear-site-data', 'x-correlation-id', 'idempotent-replayed'];

/** ADR-0014 (E-12): the API's own body limit (create-app.ts), enforced here before the body is forwarded. */
export const MAX_BODY_BYTES = 64 * 1024;
const DEFAULT_TIMEOUT_MS = 15_000;
const fail = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store' } });

interface ProxyRequest {
  method: string;
  headers: Headers;
  nextUrl: URL;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export function createApiProxy(apiUrl: () => string = () => process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000', opts: { timeoutMs?: number } = {}) {
  return async function proxy(req: ProxyRequest, ctx: { params: Promise<{ path: string[] }> }): Promise<Response> {
    const { path } = await ctx.params;
    if (path.some((p) => p === '..' || p === '.' || p.includes('/') || p.includes('\\'))) return new Response(null, { status: 400 });
    const target = new URL(`/api/v1/${path.map(encodeURIComponent).join('/')}`, apiUrl());
    target.search = req.nextUrl.search;

    const headers = new Headers();
    for (const h of REQ_HEADERS) {
      const v = req.headers.get(h);
      if (v) headers.set(h, v);
    }
    headers.set('x-forwarded-host', req.headers.get('host') ?? '');
    headers.set('x-forwarded-proto', forwardedProto(process.env));
    // R-27: the client IP for per-person throttling. Fails closed in production when the ingress hop count is not configured.
    let hops: number;
    try {
      hops = ingressHops(process.env);
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', event: 'bff_misconfigured', message: (e as Error).message }));
      return new Response(null, { status: 503 });
    }
    const clientIp = clientIpFromForwarded(req.headers.get('x-forwarded-for'), hops);
    const hasBody = !['GET', 'HEAD'].includes(req.method);
    if (hasBody && Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return fail(413);
    const body = hasBody ? await req.arrayBuffer() : null;
    if (body && body.byteLength > MAX_BODY_BYTES) return fail(413);
    // R-14 / D-51 (8): sign what the API will trust — method, forwarded host and proto, path+query, the body's SHA-256 and the client IP.
    signForwarded(headers, req.method, headers.get('x-forwarded-host')!, `${target.pathname}${target.search}`, clientIp, {
      proto: forwardedProto(process.env),
      bodySha256: bodySha256(body),
    });
    let upstream: Response;
    try {
      upstream = await fetch(target, {
        method: req.method,
        headers,
        body,
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (e) {
      // A slow API is 504, an unreachable one 502; the client already treats both as "outcome uncertain, re-read".
      const timedOut = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError';
      console.error(JSON.stringify({ level: 'error', event: timedOut ? 'bff_upstream_timeout' : 'bff_upstream_unreachable' }));
      return fail(timedOut ? 504 : 502);
    }

    const out = new Headers();
    for (const h of RES_HEADERS) {
      const v = upstream.headers.get(h);
      if (v) out.set(h, v);
    }
    for (const c of upstream.headers.getSetCookie()) out.append('set-cookie', c);
    return new Response(upstream.status === 204 ? null : upstream.body, { status: upstream.status, headers: out });
  };
}
