import { createTranslator } from '@hl/i18n';
import { ButtonLink, Card, Icon } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

/**
 * Home, following the patient reference: greeting with avatar and notification bell, "Our services" cards and a support
 * panel. Only real content and routes appear: service cards exist for enabled visit types only (home care and video
 * stay hidden while those modules are off); there is no branch pill because no branch model exists yet.
 */
export default async function Home() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  const patient = me.kind === 'ok' ? me.me.patient : null;
  const notes = me.kind === 'ok' ? await apiJson<{ items: { read: boolean }[] }>('/api/v1/notifications/me') : null;
  const unread = notes?.kind === 'ok' ? notes.data.items.filter((n) => !n.read).length : 0;
  const nf = new Intl.NumberFormat(`${locale}-${tenant.country}`);
  const services = tenant.features.clinicVisits ? [{ title: t('home.clinicVisit'), sub: t('home.clinicVisitSub') }] : [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {me.kind === 'ok' ? (
        <header className="flex items-center gap-3" data-testid="home-greeting">
          <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-[var(--brand-soft)] text-lg font-semibold text-[var(--brand-primary-strong)]">
            {(patient?.givenName ?? tenant.branding.displayName[locale]).slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm">{t('home.hello')}</p>
            <h1 className="truncate text-xl font-bold">{patient ? `${patient.givenName} ${patient.familyName}` : tenant.branding.displayName[locale]}</h1>
          </div>
          <a
            href="/appointments#notes-h"
            data-testid="home-bell"
            className="relative grid size-12 place-items-center rounded-full border border-black/10 bg-white"
          >
            <Icon name="bell" />
            <span className="sr-only">{t('home.notificationsLink')}</span>
            {unread > 0 ? (
              <span className="absolute -end-0.5 -top-0.5 grid min-w-5 place-items-center rounded-full bg-[var(--brand-primary)] px-1 text-xs font-semibold text-[var(--brand-on-primary)]">
                {nf.format(unread)}
                <span className="sr-only"> {t('notifications.unread')}</span>
              </span>
            ) : null}
          </a>
        </header>
      ) : (
        <section>
          <h1 className="text-3xl font-bold text-[var(--brand-primary-strong)]">{t('home.welcome', { name: tenant.branding.displayName[locale] })}</h1>
          <p className="mt-2 text-lg">{tenant.branding.tagline[locale]}</p>
          <p className="mt-1">{t('home.lead')}</p>
          <div className="mt-4">
            <ButtonLink href="/api/v1/auth/login?returnTo=/profile">{t('auth.signIn')}</ButtonLink>
          </div>
        </section>
      )}

      {services.length ? (
        <section aria-labelledby="our-services-h" className="grid gap-3">
          <h2 id="our-services-h" className="text-lg font-bold">
            {t('home.ourServices')}
          </h2>
          <ul className="grid gap-3">
            {services.map((s) => (
              <li key={s.title}>
                <a href="/services" data-testid="home-service" className="flex items-center gap-4 rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                  <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary-strong)]">
                    <Icon name="building" className="size-6" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{s.title}</span>
                    <span className="block text-sm">{s.sub}</span>
                  </span>
                  <span className="grid size-8 place-items-center rounded-full bg-black/5">
                    <Icon name="chevron" className="size-4" />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <a href="/help" data-testid="home-support" className="flex items-center gap-4 rounded-3xl bg-[var(--brand-primary)] p-5 text-[var(--brand-on-primary)]">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/15">
          <Icon name="help" className="size-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold">{t('home.supportTitle')}</span>
          <span className="block text-sm">{t('home.supportSub')}</span>
        </span>
        <span className="grid size-9 place-items-center rounded-full bg-white/20">
          <Icon name="chevron" className="size-4" />
        </span>
      </a>

      <Card title={t('home.emergency')}>
        <p>{tenant.branding.emergencyNotice[locale]}</p>
      </Card>
    </div>
  );
}
