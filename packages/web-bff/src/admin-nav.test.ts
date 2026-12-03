/**
 * Supervisor nav fix (D-46): the admin menu shows a page only to roles whose permissions let them open it — the same `can()` check
 * the API applies — so a clinical supervisor no longer sees links to pages that answer "not for you".
 */
import { describe, expect, it } from 'vitest';
import { homeHref, visibleNav, type AdminNavGroup } from './admin-nav.js';

const GROUPS: AdminNavGroup[] = [
  { labelKey: 'admin.group.overview', items: [{ href: '/', labelKey: 'admin.nav.dashboard', requires: 'tenant.configure' }] },
  {
    labelKey: 'admin.group.operations',
    items: [
      { href: '/bookings', labelKey: 'admin.nav.bookings', requires: 'tenant.configure' },
      { href: '/patients', labelKey: 'admin.nav.patients', requires: 'patient.search' },
    ],
  },
  { labelKey: 'admin.group.configuration', items: [{ href: '/release', labelKey: 'admin.nav.release', requires: 'release.view' }] },
];
const hrefs = (g: AdminNavGroup[]) => g.flatMap((x) => x.items.map((i) => i.href));

describe('admin navigation by role', () => {
  it('a clinical supervisor sees only the release page, and empty groups disappear', () => {
    const g = visibleNav(GROUPS, ['clinical_supervisor']);
    expect(hrefs(g)).toEqual(['/release']);
    expect(g.map((x) => x.labelKey)).toEqual(['admin.group.configuration']);
  });

  it('a tenant admin sees every page', () => {
    expect(hrefs(visibleNav(GROUPS, ['tenant_admin']))).toEqual(['/', '/bookings', '/patients', '/release']);
  });

  it('unknown role strings grant nothing; roles combine', () => {
    expect(hrefs(visibleNav(GROUPS, ['superuser']))).toEqual([]);
    expect(hrefs(visibleNav(GROUPS, ['scheduler', 'clinical_supervisor']))).toEqual(['/release']);
  });

  it('home is the first page the role can open', () => {
    expect(homeHref(GROUPS, ['tenant_admin'])).toBe('/');
    expect(homeHref(GROUPS, ['clinical_supervisor'])).toBe('/release');
    expect(homeHref(GROUPS, ['patient'])).toBeNull();
  });
});
