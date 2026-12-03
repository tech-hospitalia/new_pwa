import { iconRoute } from '@hl/web-bff/pwa-routes';

// `?maskable` (manifest) gets extra padding so the initial survives circular masks.
export const GET = (req: Request) => iconRoute(512, new URL(req.url).searchParams.has('maskable'));
export const dynamic = 'force-dynamic';
