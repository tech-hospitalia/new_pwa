'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Icon } from '@hl/ui';
import { isCurrent, type NavLink } from './nav-client.js';

export interface NavGroup {
  label: string;
  links: NavLink[];
}

const KEY = 'hl-admin-sidebar';

/**
 * Admin workspace frame (desktop-first): top bar + 256 px grouped sidebar that collapses (per-viewer preference only,
 * no data). Below 1024 px the sidebar overlays the canvas and starts closed.
 */
export function AdminFrame({ brand, menuLabel, groups, actions, children }: { brand: string; menuLabel: string; groups: NavGroup[]; actions: ReactNode; children: ReactNode }) {
  const pathname = usePathname() ?? '/';
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(KEY);
    } catch {
      /* storage unavailable: use the default */
    }
    setOpen(stored ? stored === 'open' : window.matchMedia('(min-width: 1024px)').matches);
  }, []);
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem(KEY, o ? 'closed' : 'open');
      } catch {
        /* ignore */
      }
      return !o;
    });
  const hasNav = groups.length > 0;
  return (
    <div className="admin-ws flex min-h-dvh flex-col" data-testid="admin-root">
      <header className="flex min-h-16 flex-wrap items-center gap-3 border-b border-[var(--admin-border)] bg-[var(--admin-surface)] px-4 py-2">
        {hasNav ? (
          <button
            type="button"
            data-testid="admin-sidebar-toggle"
            aria-controls="admin-sidebar"
            aria-expanded={open}
            onClick={toggle}
            className="min-h-11 rounded-lg border border-[var(--admin-border)] px-3 font-medium"
          >
            {menuLabel}
          </button>
        ) : null}
        <a href="/" className="text-base font-semibold">
          {brand}
        </a>
        <div className="ms-auto flex flex-wrap items-center gap-3">{actions}</div>
      </header>
      <div className="relative flex flex-1">
        {hasNav ? (
          <aside
            id="admin-sidebar"
            data-testid="admin-sidebar"
            hidden={!open}
            className="w-64 shrink-0 overflow-y-auto bg-[var(--admin-sidebar)] px-3 py-5 text-[var(--admin-sidebar-text)] max-lg:absolute max-lg:inset-y-0 max-lg:start-0 max-lg:z-30"
          >
            {groups.map((g) => (
              <nav key={g.label} aria-label={g.label} className="mb-5">
                <h2 className="mb-1 px-3 text-sm font-medium text-[var(--admin-sidebar-muted)]">{g.label}</h2>
                <ul className="grid gap-1">
                  {g.links.map((l) => {
                    const current = isCurrent(pathname, l.href);
                    return (
                      <li key={l.href}>
                        <a
                          href={l.href}
                          aria-current={current ? 'page' : undefined}
                          className={`flex min-h-11 items-center gap-3 rounded-lg border-s-4 px-3 ${
                            current ? 'border-[var(--admin-accent)] bg-[var(--admin-sidebar-active)] font-semibold' : 'border-transparent hover:bg-white/10'
                          }`}
                        >
                          {l.icon ? <Icon name={l.icon} /> : null}
                          {l.label}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </nav>
            ))}
          </aside>
        ) : null}
        <main id="main" data-testid="admin-canvas" className="min-w-0 flex-1 bg-[var(--admin-canvas)] px-4 py-6 lg:px-8">
          <div className="mx-auto max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
