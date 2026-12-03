'use client';

import { usePathname } from 'next/navigation';
import { Icon, type IconName } from '@hl/ui';

export interface NavLink {
  href: string;
  label: string;
  icon?: IconName;
}

/** Current page = exact match, or a section prefix (e.g. /appointments/123 marks "/appointments"); "/" only matches itself. */
export function isCurrent(pathname: string, href: string): boolean {
  if (href === '/') return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Header navigation with aria-current. `hideOnMobile` when the patient bottom tabs take over on narrow screens. */
export function HeaderNav({ label, links, hideOnMobile }: { label: string; links: NavLink[]; hideOnMobile: boolean }) {
  const pathname = usePathname() ?? '/';
  return (
    <nav aria-label={label} className={`mx-auto max-w-5xl px-4 pb-2 ${hideOnMobile ? 'hidden md:block' : ''}`} data-testid={hideOnMobile ? 'patient-header-nav' : undefined}>
      <ul className="flex flex-wrap gap-x-5 gap-y-1">
        {links.map((n) => {
          const current = isCurrent(pathname, n.href);
          return (
            <li key={n.href}>
              <a href={n.href} aria-current={current ? 'page' : undefined} className={`inline-block py-2 underline-offset-4 hover:underline ${current ? 'font-semibold underline' : ''}`}>
                {n.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Patient bottom navigation (narrow screens only), per the reference: a floating rounded bar in the tenant primary
 * colour; the current item is a white capsule with icon and label. Safe-area aware; mirrors automatically in RTL.
 */
export function BottomTabs({ label, links }: { label: string; links: NavLink[] }) {
  const pathname = usePathname() ?? '/';
  return (
    <nav aria-label={label} data-testid="patient-tabs" className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
      <ul
        className="mx-auto grid max-w-md gap-1 rounded-full bg-[var(--brand-primary)] p-1.5 text-[var(--brand-on-primary)] shadow-lg"
        style={{ gridTemplateColumns: links.map((l) => (isCurrent(pathname, l.href) ? 'minmax(0, 2.2fr)' : 'minmax(0, 1fr)')).join(' ') }}
      >
        {links.map((n) => {
          const current = isCurrent(pathname, n.href);
          return (
            <li key={n.href}>
              <a
                href={n.href}
                aria-current={current ? 'page' : undefined}
                className={`flex min-h-12 items-center justify-center gap-1.5 rounded-full px-2 text-center text-sm leading-tight focus-visible:outline-[var(--brand-on-primary)] ${
                  current ? 'bg-white font-semibold text-[var(--brand-primary-strong)]' : ''
                }`}
              >
                {n.icon ? <Icon name={n.icon} /> : null}
                {/* Reference: only the current tab shows its label; the others keep it for assistive technology. */}
                <span className={n.icon && !current ? 'sr-only' : 'truncate'}>{n.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
