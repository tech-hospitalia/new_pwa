import './globals.css';

// Shared tenant root layout: neutral for unknown hosts, tenant tokens + lang/dir otherwise (ADR-0006).
export { TenantRootLayout as default, generateMetadata, viewport } from '@hl/web-bff/shell';
export const dynamic = 'force-dynamic';
