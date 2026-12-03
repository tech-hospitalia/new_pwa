import type { ReactNode } from 'react';
import { AdminShell } from '@hl/web-bff/admin-shell';
import { ADMIN_NAV } from '@/lib/nav';

/** Grouped by task; each role sees only the routes its permissions open (D-46). No placeholders. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AdminShell groups={ADMIN_NAV}>{children}</AdminShell>;
}
