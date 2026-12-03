import 'server-only';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ImageResponse } from 'next/og';
import { direction } from '@hl/i18n';
import { buildManifest, buildServiceWorker } from './pwa.js';
import { apiGet, getTenant } from './server.js';

/** Next build id identifies the worker version, so every deployment installs a new worker and drops old caches. */
function buildVersion(): string {
  try {
    return readFileSync(join(process.cwd(), '.next', 'BUILD_ID'), 'utf8').trim().replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64) || 'dev';
  } catch {
    return 'dev';
  }
}

const notFound = () => new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

/** GET /manifest.webmanifest — public branding only (no user data). Unknown hosts get 404. */
export async function manifestRoute(): Promise<Response> {
  const tenant = await getTenant();
  if (!tenant) return notFound();
  const b = tenant.branding;
  const lang = b.defaultLocale;
  const m = buildManifest({
    name: b.displayName[lang],
    shortName: b.displayName[lang].slice(0, 24),
    lang,
    dir: direction(lang),
    themeColor: b.colors.primaryStrong,
    backgroundColor: b.colors.surface,
  });
  return new Response(JSON.stringify(m), { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' } });
}

/**
 * D-47 (D-43 (b)): the worker is what installs, caches and offers an update, so it is served only when the tenant's clinical owner
 * has accepted the release under review. Held (or the answer unavailable) → 503 no-store: a browser keeps its current worker and
 * offers no update; a first visit installs nothing. Fails closed.
 */
async function updateAllowed(): Promise<boolean> {
  try {
    const r = await apiGet('/api/v1/release/status', false);
    return r.ok && ((await r.json()) as { updateAllowed?: unknown }).updateAllowed === true;
  } catch {
    return false;
  }
}

/** GET /sw.js — static-only worker; served no-cache so updates are found on every navigation. */
export async function serviceWorkerRoute(): Promise<Response> {
  const tenant = await getTenant();
  if (!tenant) return notFound();
  if (!(await updateAllowed())) {
    return new Response('Update held until the clinical owner accepts this release.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '3600' },
    });
  }
  return new Response(buildServiceWorker(buildVersion()), {
    headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' },
  });
}

/** Generated PNG icon in the tenant colour with the tenant initial (no external assets, no real logos). */
export async function iconRoute(size: number, padded = false): Promise<Response> {
  const tenant = await getTenant();
  if (!tenant) return notFound();
  const c = tenant.branding.colors;
  const initial = (tenant.branding.displayName.en.trim()[0] ?? 'H').toUpperCase();
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: c.primaryStrong }}>
        <div style={{ display: 'flex', fontSize: Math.round(size * (padded ? 0.42 : 0.55)), fontWeight: 700, color: c.onPrimary }}>{initial}</div>
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': 'no-cache' } },
  );
}
