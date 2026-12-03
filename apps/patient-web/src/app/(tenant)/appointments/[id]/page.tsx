import { notFound } from 'next/navigation';
import type { Appointment, PatientEncounterView } from '@hl/contracts';
import { createTranslator } from '@hl/i18n';
import { priceView, statusKey } from '@hl/patient-flow';
import { Alert, ButtonLink, Card, StatusBadge } from '@hl/ui';
import { CancelAppointment } from '@/components/cancel-appointment';
import { dateTime } from '@hl/i18n';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AppointmentDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const sp = await searchParams;
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  if (me.kind !== 'ok') {
    return (
      <div className="grid gap-4">
        <Alert tone="warning">{t('error.unauthenticated')}</Alert>
        <div>
          <ButtonLink href="/api/v1/auth/login?returnTo=/appointments">{t('auth.signIn')}</ButtonLink>
        </div>
      </div>
    );
  }
  const r = await apiJson<Appointment>(`/api/v1/appointments/${id}`);
  if (r.kind === 'not_found') notFound();
  if (r.kind !== 'ok') return <Alert tone="error">{t('error.generic')}</Alert>;
  const a = r.data;
  const fmt = { country: tenant.country, timezone: tenant.timezone, currency: tenant.currency };
  // Released visit summary only (ADR-0011): anything else is a 404 and renders nothing. Fetched per request, never cached.
  const summary = await apiJson<PatientEncounterView>(`/api/v1/appointments/${id}/encounter`);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {sp.confirmed === '1' && a.status === 'confirmed' ? (
        <div role="status">
          <Alert tone="success">{t('book.confirmed')}</Alert>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{t('appointments.detailTitle')}</h1>
        <StatusBadge label={t(statusKey(a.status))} />
      </div>
      <Card>
        <dl className="grid gap-2 sm:grid-cols-[max-content_1fr] sm:gap-x-6">
          <dt className="font-medium">{t('nav.services')}</dt>
          <dd>{a.service.name[locale]}</dd>
          <dt className="font-medium">{t('book.when')}</dt>
          <dd data-testid="appointment-when">{dateTime(a.startsAt, locale, fmt)}</dd>
          <dt className="font-medium">{t('book.provider')}</dt>
          <dd>{a.provider.displayName[locale]}</dd>
          <dt className="font-medium">{t('book.branch')}</dt>
          <dd data-testid="appointment-branch">{a.branch.name[locale]}</dd>
          <dt className="font-medium">{t('services.location')}</dt>
          <dd>{a.service.location[locale]}</dd>
          <dt className="font-medium">{t('book.total')}</dt>
          <dd>{priceView(a, locale, fmt).total}</dd>
          <dt className="font-medium">{t('book.policy')}</dt>
          <dd>{t('services.cancellation', { hours: a.cancellationHours })}</dd>
        </dl>
      </Card>
      {summary.kind === 'ok' ? (
        <section aria-labelledby="visit-summary-h" className="rounded-2xl border border-black/10 bg-white/80 p-5 shadow-sm" data-testid="visit-summary">
          <h2 id="visit-summary-h" className="text-lg font-semibold">
            {t('visit.title')}
          </h2>
          <p className="mt-1 text-sm">{t('visit.sharedAt', { when: dateTime(summary.data.encounter.releasedAt, locale, fmt) })}</p>
          <p className="mt-3 whitespace-pre-wrap" dir="auto">
            {summary.data.encounter.note}
          </p>
          {summary.data.addenda.length > 0 ? (
            <div className="mt-4 grid gap-2">
              <h3 className="font-semibold">{t('visit.addenda')}</h3>
              <ul className="grid gap-2">
                {summary.data.addenda.map((ad) => (
                  <li key={ad.createdAt} className="rounded-xl border border-black/10 p-3">
                    <p className="whitespace-pre-wrap" dir="auto">
                      {ad.body}
                    </p>
                    <p className="mt-1 text-sm">{dateTime(ad.releasedAt, locale, fmt)}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
      {a.canCancel || a.canReschedule ? (
        <div className="flex flex-wrap gap-3">
          {a.canReschedule ? (
            <ButtonLink variant="secondary" href={`/book/${a.service.id}?reschedule=${a.id}`}>
              {t('appointments.reschedule')}
            </ButtonLink>
          ) : null}
          {a.canCancel ? <CancelAppointment id={a.id} version={a.version} csrfToken={me.me.csrfToken} locale={locale} /> : null}
        </div>
      ) : a.status === 'confirmed' ? (
        <Alert tone="info">{t('appointments.policyClosed')}</Alert>
      ) : null}
      <div>
        <ButtonLink variant="ghost" href="/appointments">
          {t('appointments.title')}
        </ButtonLink>
      </div>
    </div>
  );
}
