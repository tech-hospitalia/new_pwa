import 'server-only';
import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import type { CurrentTenantResponse } from '@hl/contracts';
import { createTranslator, direction, type MessageKey } from '@hl/i18n';
import { brandingCssVariables, publicBrandingSchema } from '@hl/tenant-config';
import { SkipLink, type IconName } from '@hl/ui';
import { getLocale, getMe, getTenant } from './server.js';
import { HistoryPrivacyGuard, OfflineNotice, PwaRegister } from './pwa-client.js';
import { SignOutButton } from './sign-out-button.js';
import { BottomTabs, HeaderNav } from './nav-client.js';
import { LangSwitch } from './lang-switch.js';
import { SessionTimeoutNotice, SignedOutAnnouncer } from './session-timeout.js';

type Tenant = CurrentTenantResponse['tenant'];

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export async function generateMetadata(): Promise<Metadata> {
  const tenant = await getTenant();
  if (!tenant) return { title: 'Not found', robots: { index: false } };
  const locale = await getLocale(tenant.branding.defaultLocale);
  return { title: tenant.branding.displayName[locale], robots: { index: false } };
}

/** Root layout: neutral when the host is unknown (no tenant branding leaks); otherwise tenant tokens + lang/dir. */
export async function TenantRootLayout({ children }: { children: ReactNode }) {
  const tenant = await getTenant();
  if (!tenant) {
    return (
      <html lang="en" dir="ltr">
        <body>{children}</body>
      </html>
    );
  }
  const locale = await getLocale(tenant.branding.defaultLocale);
  const vars = brandingCssVariables(publicBrandingSchema.parse(tenant.branding));
  return (
    <html lang={locale} dir={direction(locale)} style={vars as CSSProperties} data-tenant={tenant.slug}>
      <body>{children}</body>
    </html>
  );
}

/** Neutral, non-enumerating page for unknown hosts and missing routes. Deliberately bilingual and unbranded. */
export function NotFoundPage() {
  return (
    <main id="main" className="mx-auto max-w-xl p-6">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p lang="ar" dir="rtl" className="mt-2">
        تعذّر العثور على هذه الصفحة.
      </p>
    </main>
  );
}

export interface NavItem {
  href: string;
  labelKey: MessageKey;
  icon?: IconName;
}

export interface AppShellProps {
  children: ReactNode;
  /** Appended to the tenant name in the header, e.g. "provider.title". */
  titleKey?: MessageKey;
  /** Navigation for this surface; may depend on tenant features (disabled modules are not exposed). */
  nav: (tenant: Tenant) => NavItem[];
  /** Show navigation to anonymous visitors (patient site) or only after sign-in (workforce consoles). */
  navForAnonymous: boolean;
  /** Footer with privacy/terms links (patient site). */
  legalLinks: boolean;
  signInReturnTo: string;
  /** Installable patient PWA: registers the static-only service worker and shows offline/update notices (ADR-0010). */
  pwa?: boolean;
  /** Patient surface: bottom tab bar on narrow screens (the header navigation shows from the md breakpoint). */
  mobileTabs?: boolean;
  /** Workforce surface whose 15-minute inactivity limit is announced 2 minutes ahead (D-50). */
  sessionTimeout?: 'provider' | 'admin';
}

/** Shared tenant-branded page frame for all three surfaces: skip link, header, language switch, auth, nav, footer. */
export async function AppShell({ children, titleKey, nav, navForAnonymous, legalLinks, signInReturnTo, pwa = false, mobileTabs = false, sessionTimeout }: AppShellProps) {
  const tenant = await getTenant();
  if (!tenant) notFound();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  const other = locale === 'ar' ? 'en' : 'ar';
  const items = me.kind === 'ok' || navForAnonymous ? nav(tenant) : [];
  const name = tenant.branding.displayName[locale];
  const navLabel = titleKey ? t(titleKey) : name;
  const links = items.map((n) => ({ href: n.href, label: t(n.labelKey), ...(n.icon ? { icon: n.icon } : {}) }));

  return (
    <>
      {/* Every surface: hide private content before the back/forward cache stores it; reload on restore (ADR-0010). */}
      <HistoryPrivacyGuard />
      {sessionTimeout && me.kind === 'ok' ? (
        <SessionTimeoutNotice
          surface={sessionTimeout}
          copy={{ title: t('session.expiringTitle'), text: t('session.expiringText'), stayLabel: t('session.stay'), signedOut: t('session.signedOut'), stayError: t('session.stayError') }}
        />
      ) : null}
      {sessionTimeout ? <SignedOutAnnouncer message={t('session.signedOut')} /> : null}
      <SkipLink>{t('nav.skip')}</SkipLink>
      <header className="border-b border-black/10 bg-[var(--brand-primary)] text-[var(--brand-on-primary)]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <a href="/" className="text-lg font-bold">
            {titleKey ? `${name} · ${t(titleKey)}` : name}
          </a>
          <div className="flex items-center gap-3">
            <LangSwitch to={other} label={t('locale.switch')} srLabel={t('locale.switchLabel')} />
            {me.kind === 'ok' ? (
              <SignOutButton label={t('auth.signOut')} csrfToken={me.me.csrfToken} />
            ) : (
              <a
                href={`/api/v1/auth/login?returnTo=${encodeURIComponent(signInReturnTo)}`}
                className="rounded-lg bg-[var(--brand-on-primary)] px-3 py-2 font-semibold text-[var(--brand-primary-strong)]"
              >
                {t('auth.signIn')}
              </a>
            )}
          </div>
        </div>
        {items.length > 0 ? <HeaderNav label={navLabel} links={links} hideOnMobile={mobileTabs} /> : null}
      </header>
      <main id="main" className={`mx-auto max-w-5xl px-4 py-6 ${mobileTabs && links.length ? 'pb-28 md:pb-6' : ''}`}>
        {pwa ? (
          <div className="contents">
            <OfflineNotice label={t('pwa.offline')} />
            <PwaRegister updateLabel={t('pwa.updateAvailable')} reloadLabel={t('pwa.reload')} />
          </div>
        ) : null}
        {children}
      </main>
      <footer className={`mx-auto max-w-5xl border-t border-black/10 px-4 py-6 text-sm ${mobileTabs && links.length ? 'pb-28 md:pb-6' : ''}`}>
        <p className={legalLinks ? 'mb-2 font-medium' : undefined}>{t('footer.demo')}</p>
        {legalLinks ? (
          <ul className="flex flex-wrap gap-4">
            <li>
              <a className="underline" href="/privacy">
                {t('footer.privacy')}
              </a>
            </li>
            <li>
              <a className="underline" href="/terms">
                {t('footer.terms')}
              </a>
            </li>
          </ul>
        ) : null}
      </footer>
      {mobileTabs && links.length ? <BottomTabs label={navLabel} links={links} /> : null}
    </>
  );
}
