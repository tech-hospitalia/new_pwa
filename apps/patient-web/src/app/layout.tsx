import './globals.css';
import type { Metadata } from 'next';
import { generateMetadata as shellMetadata } from '@hl/web-bff/shell';

// Shared tenant root layout: neutral for unknown hosts, tenant tokens + lang/dir otherwise (ADR-0006).
export { TenantRootLayout as default, viewport } from '@hl/web-bff/shell';
export const dynamic = 'force-dynamic';

/** Patient site is installable (ADR-0010): tenant manifest and generated icons on verified hosts only. */
export async function generateMetadata(): Promise<Metadata> {
  const base = await shellMetadata();
  if (base.title === 'Not found') return base;
  return {
    ...base,
    manifest: '/manifest.webmanifest',
    icons: { icon: [{ url: '/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }] },
    appleWebApp: { capable: true, statusBarStyle: 'default' },
  };
}
