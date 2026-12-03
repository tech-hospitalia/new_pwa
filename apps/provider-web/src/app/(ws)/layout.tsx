import type { ReactNode } from 'react';
import { AppShell } from '@hl/web-bff/shell';

const NAV = [
  { href: '/', labelKey: 'provider.nav.schedule', icon: 'calendar' },
  { href: '/patients', labelKey: 'provider.nav.patients', icon: 'user' },
] as const;

export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell titleKey="provider.title" nav={() => [...NAV]} navForAnonymous={false} legalLinks={false} signInReturnTo="/" sessionTimeout="provider">
      {children}
    </AppShell>
  );
}
