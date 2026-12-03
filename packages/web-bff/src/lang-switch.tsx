'use client';

import { usePathname } from 'next/navigation';
import type { Locale } from '@hl/i18n';

/**
 * ADR-0020 §3 (W-13): the language switch returns to the page being read, not the home page. Only the path travels (no query
 * string), and `/lang` accepts only a same-site path.
 */
export function LangSwitch({ to, label, srLabel }: { to: Locale; label: string; srLabel: string }) {
  const pathname = usePathname() || '/';
  return (
    <a href={`/lang?to=${to}&next=${encodeURIComponent(pathname)}`} className="rounded px-2 py-1 underline underline-offset-4">
      {/* Visible text first so the accessible name contains it (WCAG 2.5.3). */}
      <span lang={to}>{label}</span>
      <span className="sr-only"> — {srLabel}</span>
    </a>
  );
}
