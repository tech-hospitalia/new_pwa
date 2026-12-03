import { createTranslator, type MessageKey } from '@hl/i18n';
import { Alert, ButtonLink, StatusBadge } from '@hl/ui';
import { ScheduleActions } from '@/components/schedule-actions';
import { dateTime, dayKey, dayLabel, todayIn } from '@hl/i18n';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

interface Item {
  id: string;
  status: string;
  startsAt: string;
  endsAt: string;
  version: number;
  service: { name: { ar: string; en: string } };
  patient: { givenName: string; familyName: string };
}

/** F06 read side: the signed-in clinician's assigned appointments for the next 7 days. */
export default async function SchedulePage() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  if (me.kind !== 'ok') {
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">{t('provider.title')}</h1>
        <Alert tone="warning">{t('error.unauthenticated')}</Alert>
        <div>
          <ButtonLink href="/api/v1/auth/login?returnTo=/">{t('auth.signIn')}</ButtonLink>
        </div>
      </div>
    );
  }
  const fmt = { country: tenant.country, timezone: tenant.timezone, currency: tenant.currency };
  const r = await apiJson<{ items: Item[] }>(`/api/v1/provider/schedule?from=${todayIn(fmt)}&days=7`);
  if (r.kind === 'forbidden') return <Alert tone="warning">{t('provider.notProvider')}</Alert>;
  if (r.kind !== 'ok') return <Alert tone="error">{t('error.generic')}</Alert>;
  const days = [...new Set(r.data.items.map((i) => dayKey(i.startsAt, fmt)))];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">
        {t('provider.title')} — {t('provider.week')}
      </h1>
      {days.length === 0 ? <p>{t('provider.empty')}</p> : null}
      {days.map((d) => (
        <section key={d} aria-labelledby={`d-${d}`} className="grid gap-2">
          <h2 id={`d-${d}`} className="text-lg font-semibold">
            {dayLabel(d, locale, fmt)}
          </h2>
          <ul className="grid gap-2" data-testid="schedule">
            {r.data.items
              .filter((i) => dayKey(i.startsAt, fmt) === d)
              .map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white/80 p-4">
                  <div>
                    <p className="font-semibold">{dateTime(i.startsAt, locale, fmt)}</p>
                    <p>{i.service.name[locale]}</p>
                    <p className="text-sm">
                      {t('provider.patient')}: {i.patient.givenName} {i.patient.familyName}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge label={t(`status.${i.status}` as MessageKey)} />
                    {i.status === 'confirmed' ? <ScheduleActions id={i.id} version={i.version} csrfToken={me.me.csrfToken} locale={locale} /> : null}
                    {['checked_in', 'in_progress', 'service_delivered', 'completed'].includes(i.status) ? (
                      <ButtonLink variant="secondary" href={`/appointments/${i.id}`}>
                        {t('encounter.open')}
                      </ButtonLink>
                    ) : null}
                  </div>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
