import { notFound } from 'next/navigation';
import type { ProviderEncounterView } from '@hl/contracts';
import { createTranslator, dateTime, type MessageKey } from '@hl/i18n';
import { Alert, ButtonLink, Card, StatusBadge } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { EncounterEditor } from '@/components/encounter-editor';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** F06: visit detail with the clinical note. Only the assigned clinician gets data (API returns 404 to everyone else). */
export default async function VisitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  if (me.kind !== 'ok') {
    return (
      <div className="grid gap-4">
        <Alert tone="warning">{t('error.unauthenticated')}</Alert>
        <div>
          <ButtonLink href="/api/v1/auth/login?returnTo=/">{t('auth.signIn')}</ButtonLink>
        </div>
      </div>
    );
  }
  const r = await apiJson<ProviderEncounterView>(`/api/v1/provider/appointments/${id}/encounter`);
  if (r.kind === 'not_found') notFound();
  if (r.kind === 'forbidden') return <Alert tone="warning">{t('provider.notProvider')}</Alert>;
  if (r.kind !== 'ok') return <Alert tone="error">{t('error.generic')}</Alert>;
  const v = r.data;
  const fmt = { country: tenant.country, timezone: tenant.timezone, currency: tenant.currency };
  const writable = ['checked_in', 'in_progress', 'service_delivered', 'completed'].includes(v.appointment.status);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{t('encounter.title')}</h1>
        <StatusBadge label={t(`status.${v.appointment.status}` as MessageKey)} />
      </div>
      <Card>
        <dl className="grid gap-2 sm:grid-cols-[max-content_1fr] sm:gap-x-6">
          <dt className="font-medium">{t('provider.patient')}</dt>
          <dd>
            {v.appointment.patient.givenName} {v.appointment.patient.familyName}
          </dd>
          <dt className="font-medium">{t('nav.services')}</dt>
          <dd>{v.appointment.service.name[locale]}</dd>
          <dt className="font-medium">{t('book.when')}</dt>
          <dd>{dateTime(v.appointment.startsAt, locale, fmt)}</dd>
        </dl>
      </Card>
      <EncounterEditor
        appointmentId={id}
        view={{ encounter: v.encounter, addenda: v.addenda, voided: v.voided }}
        writable={writable}
        csrfToken={me.me.csrfToken}
        locale={locale}
        fmt={fmt}
      />
      <div>
        <ButtonLink variant="ghost" href="/">
          {t('encounter.back')}
        </ButtonLink>
      </div>
    </div>
  );
}
