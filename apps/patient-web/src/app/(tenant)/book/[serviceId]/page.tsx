import { notFound } from 'next/navigation';
import type { Appointment, Branch, ConsentState, ServiceDetail, Slot } from '@hl/contracts';
import { createTranslator } from '@hl/i18n';
import { Alert, ButtonLink } from '@hl/ui';
import { BookingFlow } from '@/components/booking-flow';
import { todayIn } from '@hl/i18n';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BookPage({
  params,
  searchParams,
}: {
  params: Promise<{ serviceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { serviceId } = await params;
  if (!UUID.test(serviceId)) notFound();
  const sp = await searchParams;
  const rescheduleId = typeof sp.reschedule === 'string' && UUID.test(sp.reschedule) ? sp.reschedule : null;
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);

  const svc = await apiJson<ServiceDetail>(`/api/v1/services/${serviceId}`);
  if (svc.kind === 'not_found') notFound();
  if (svc.kind !== 'ok') return <Alert tone="error">{t('error.generic')}</Alert>;
  const s = svc.data;
  const title = t(rescheduleId ? 'book.rescheduleTitle' : 'book.title', { service: s.name[locale] });

  const me = await getMe();
  if (me.kind !== 'ok') {
    const returnTo = `/book/${serviceId}`;
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">{title}</h1>
        <Alert tone="warning">{t('book.signInFirst')}</Alert>
        <div>
          <ButtonLink href={`/api/v1/auth/login?returnTo=${encodeURIComponent(returnTo)}`}>{t('auth.signIn')}</ButtonLink>
        </div>
      </div>
    );
  }
  const consent = await apiJson<ConsentState>('/api/v1/consents/me');
  const blocked = !me.me.patient ? 'book.profileFirst' : consent.kind === 'ok' && !consent.data.bookingAllowed ? 'book.consentFirst' : null;
  if (blocked) {
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">{title}</h1>
        <Alert tone="warning">{t(blocked)}</Alert>
        <div>
          <ButtonLink href="/profile">{t('book.goToProfile')}</ButtonLink>
        </div>
      </div>
    );
  }

  let reschedule: Pick<Appointment, 'id' | 'version' | 'provider'> | null = null;
  if (rescheduleId) {
    const a = await apiJson<Appointment>(`/api/v1/appointments/${rescheduleId}`);
    if (a.kind !== 'ok' || a.data.service.id !== serviceId || !a.data.canReschedule) notFound();
    reschedule = { id: a.data.id, version: a.data.version, provider: a.data.provider };
  }

  const [slots, branches] = await Promise.all([
    apiJson<{ items: Slot[] }>(`/api/v1/services/${serviceId}/availability?from=${todayIn(tenant)}&days=7${reschedule ? `&providerId=${reschedule.provider.id}` : ''}`),
    apiJson<{ items: Branch[] }>('/api/v1/branches'),
  ]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <h1 className="text-2xl font-bold">{title}</h1>
      <BookingFlow
        locale={locale}
        tenant={{ country: tenant.country, timezone: tenant.timezone, currency: tenant.currency }}
        service={{ id: s.id, name: s.name, priceMinor: s.priceMinor, taxMinor: s.taxMinor, currency: s.currency, cancellationHours: s.cancellationHours, location: s.location }}
        providers={s.providers.map((p) => ({ id: p.id, displayName: p.displayName }))}
        slots={slots.kind === 'ok' ? slots.data.items : null}
        branches={branches.kind === 'ok' ? branches.data.items.map((b) => ({ id: b.id, name: b.name })) : []}
        csrfToken={me.me.csrfToken}
        reschedule={reschedule ? { id: reschedule.id, version: reschedule.version } : null}
      />
    </div>
  );
}
