import 'server-only';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { currentTenantResponseSchema, meResponseSchema, type CurrentTenantResponse, type MeResponse } from '@hl/contracts';
import { isLocale, type Locale } from '@hl/i18n';
import { clientIpFromForwarded, forwardedProto, ingressHops } from './client-ip.js';
import { EMPTY_BODY_SHA256, signForwarded } from './internal-auth.js';

const API = () => process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';

/**
 * Server-side call to the API as the trusted BFF. The tenant is never chosen here: the browser's Host is forwarded
 * as X-Forwarded-Host and the API resolves it against verified domains (and surfaces).
 */
export async function apiGet(path: string, withSession = true): Promise<Response> {
  const h = await headers();
  const out: Record<string, string> = {
    'x-forwarded-host': h.get('host') ?? '',
    // Never forward a browser-supplied proto; derive it from deployment config (security review LOW).
    'x-forwarded-proto': forwardedProto(process.env),
  };
  if (withSession) {
    const c = h.get('cookie');
    if (c) out.cookie = c;
  }
  // R-27: the client IP for per-person throttling (throws in production when the ingress hop count is not configured).
  const clientIp = clientIpFromForwarded(h.get('x-forwarded-for'), ingressHops(process.env));
  signForwarded({ set: (k, v) => (out[k] = v) }, 'GET', out['x-forwarded-host']!, path, clientIp, { proto: forwardedProto(process.env), bodySha256: EMPTY_BODY_SHA256 });
  return fetch(`${API()}${path}`, { headers: out, cache: 'no-store', redirect: 'manual' });
}

export type Fetched<T> = { kind: 'ok'; data: T } | { kind: 'anonymous' } | { kind: 'forbidden' } | { kind: 'not_found' } | { kind: 'error'; code?: string };

/** Typed GET with explicit outcome kinds so pages render the right empty/error state. */
export async function apiJson<T>(path: string, parse?: (v: unknown) => T): Promise<Fetched<T>> {
  try {
    const r = await apiGet(path);
    if (r.status === 401) return { kind: 'anonymous' };
    if (r.status === 403) return { kind: 'forbidden' };
    if (r.status === 404) return { kind: 'not_found' };
    if (!r.ok) {
      const body = (await r.json().catch(() => null)) as { error?: { code?: string } } | null;
      return { kind: 'error', ...(body?.error?.code ? { code: body.error.code } : {}) };
    }
    const json = (await r.json()) as unknown;
    return { kind: 'ok', data: parse ? parse(json) : (json as T) };
  } catch {
    return { kind: 'error' };
  }
}

export const getTenant = cache(async (): Promise<CurrentTenantResponse['tenant'] | null> => {
  try {
    const r = await apiGet('/api/v1/tenants/current', false);
    if (!r.ok) return null;
    return currentTenantResponseSchema.parse(await r.json()).tenant;
  } catch {
    return null;
  }
});

/** For pages under a tenant layout: unknown host → 404, never a null dereference. */
export async function requireTenant(): Promise<CurrentTenantResponse['tenant']> {
  const t = await getTenant();
  if (!t) notFound();
  return t;
}

export type MeResult = { kind: 'ok'; me: MeResponse } | { kind: 'anonymous' } | { kind: 'error' };

export const getMe = cache(async (): Promise<MeResult> => {
  try {
    const r = await apiGet('/api/v1/me');
    if (r.status === 401) return { kind: 'anonymous' };
    if (!r.ok) return { kind: 'error' };
    return { kind: 'ok', me: meResponseSchema.parse(await r.json()) };
  } catch {
    return { kind: 'error' };
  }
});

export const getLocale = cache(async (fallback: Locale): Promise<Locale> => {
  const v = (await cookies()).get('hl_locale')?.value;
  return isLocale(v) ? v : fallback;
});
