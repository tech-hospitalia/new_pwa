import 'server-only';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { createTranslator } from '@hl/i18n';
import { SkipLink } from '@hl/ui';
import { AdminFrame } from './admin-frame.js';
import { LangSwitch } from './lang-switch.js';
import { SessionTimeoutNotice, SignedOutAnnouncer } from './session-timeout.js';
import { visibleNav, type AdminNavGroup } from './admin-nav.js';
import { HistoryPrivacyGuard } from './pwa-client.js';
import { getLocale, getMe, getTenant } from './server.js';
import { SignOutButton } from './sign-out-button.js';

export type { AdminNavGroup } from './admin-nav.js';

/**
 * Tenant-admin workspace shell (separate from the patient shell): grouped sidebar, top bar with language switch and
 * sign-out. Navigation appears only after sign-in and lists only the pages the user's roles can open (D-46); authorisation stays with
 * the API (every page still renders its own state).
 */
export async function AdminShell({ groups, children }: { groups: AdminNavGroup[]; children: ReactNode }) {
  const tenant = await getTenant();
  if (!tenant) notFound();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  const other = locale === 'ar' ? 'en' : 'ar';
  const navGroups = me.kind === 'ok' ? visibleNav(groups, me.me.user.roles).map((g) => ({ label: t(g.labelKey), links: g.items.map((i) => ({ href: i.href, label: t(i.labelKey), ...(i.icon ? { icon: i.icon } : {}) })) })) : [];
  return (
    <>
      <HistoryPrivacyGuard />
      {me.kind === 'ok' ? (
        <SessionTimeoutNotice
          surface="admin"
          copy={{ title: t('session.expiringTitle'), text: t('session.expiringText'), stayLabel: t('session.stay'), signedOut: t('session.signedOut'), stayError: t('session.stayError') }}
        />
      ) : null}
      <SignedOutAnnouncer message={t('session.signedOut')} />
      <SkipLink>{t('nav.skip')}</SkipLink>
      <AdminFrame
        brand={`${tenant.branding.displayName[locale]} · ${t('admin.title')}`}
        menuLabel={t('admin.menu')}
        groups={navGroups}
        actions={
          <>
            <LangSwitch to={other} label={t('locale.switch')} srLabel={t('locale.switchLabel')} />
            {me.kind === 'ok' ? <SignOutButton label={t('auth.signOut')} csrfToken={me.me.csrfToken} /> : null}
          </>
        }
      >
        {children}
      </AdminFrame>
    </>
  );
}
