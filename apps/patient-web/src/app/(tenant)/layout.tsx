import type { ReactNode } from 'react';
import { AppShell } from '@hl/web-bff/shell';

export default function TenantLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell
      mobileTabs
      // Disabled modules are not exposed: Services/appointments appear only while booking is enabled for the tenant.
      nav={(tenant) => [
        { href: '/', labelKey: 'nav.home', icon: 'home' as const },
        ...(tenant.features.clinicVisits === true || tenant.features.telemedicine === true
          ? [
              { href: '/services', labelKey: 'nav.services' as const, icon: 'services' as const },
              { href: '/appointments', labelKey: 'nav.appointments' as const, icon: 'calendar' as const },
            ]
          : []),
        { href: '/profile', labelKey: 'nav.profile', icon: 'user' as const },
        { href: '/help', labelKey: 'nav.help', icon: 'help' as const },
      ]}
      navForAnonymous
      legalLinks
      signInReturnTo="/profile"
      pwa
    >
      {children}
    </AppShell>
  );
}
