import type { AdminNavGroup } from '@hl/web-bff/admin-nav';

/**
 * Admin pages grouped by task, each with the permission its API requires (D-46). Keep `requires` equal to the API's check for the
 * page's data: tenant.configure for the tenant-management pages, patient.search for patients, release.view for the release.
 */
export const ADMIN_NAV: AdminNavGroup[] = [
  { labelKey: 'admin.group.overview', items: [{ href: '/', labelKey: 'admin.nav.dashboard', icon: 'dashboard', requires: 'tenant.configure' }] },
  {
    labelKey: 'admin.group.operations',
    items: [
      { href: '/bookings', labelKey: 'admin.nav.bookings', icon: 'calendar', requires: 'tenant.configure' },
      { href: '/branches', labelKey: 'admin.nav.branches', icon: 'building', requires: 'tenant.configure' },
      { href: '/patients', labelKey: 'admin.nav.patients', icon: 'user', requires: 'patient.search' },
      { href: '/providers', labelKey: 'admin.nav.providers', icon: 'people', requires: 'tenant.configure' },
      { href: '/services', labelKey: 'admin.nav.services', icon: 'list', requires: 'tenant.configure' },
    ],
  },
  {
    labelKey: 'admin.group.configuration',
    items: [
      { href: '/branding', labelKey: 'admin.nav.branding', icon: 'palette', requires: 'tenant.configure' },
      { href: '/domains', labelKey: 'admin.nav.domains', icon: 'globe', requires: 'tenant.configure' },
      { href: '/roles', labelKey: 'admin.nav.roles', icon: 'shield', requires: 'tenant.configure' },
      { href: '/release', labelKey: 'admin.nav.release', icon: 'shield', requires: 'release.view' },
    ],
  },
  { labelKey: 'admin.group.privacy', items: [{ href: '/privacy-requests', labelKey: 'admin.nav.privacy', icon: 'lock', requires: 'tenant.configure' }] },
];
