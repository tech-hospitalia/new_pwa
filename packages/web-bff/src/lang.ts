import { isLocale } from '@hl/i18n';

/** GET /lang?to=ar|en&next=/path — sets the UI language (non-sensitive, host-only cookie), returns to a same-site path. */
export function GET(req: { nextUrl: URL }): Response {
  const to = req.nextUrl.searchParams.get('to');
  const next = req.nextUrl.searchParams.get('next') ?? '/';
  const safeNext = /^\/(?![/\\])[A-Za-z0-9\-._~/]*$/.test(next) ? next : '/';
  const headers = new Headers({ location: safeNext, 'cache-control': 'no-store' });
  if (isLocale(to)) headers.append('set-cookie', `hl_locale=${to}; Path=/; Max-Age=31536000; SameSite=Lax`);
  return new Response(null, { status: 303, headers });
}
