import { notFound } from 'next/navigation';
import type { ServiceDetail } from '@hl/contracts';
import { createTranslator } from '@hl/i18n';
import { Alert, ButtonLink, Card } from '@hl/ui';
import { priceView } from '@hl/patient-flow';
import { apiJson, getLocale, requireTenant } from '@hl/web-bff/server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ServiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const r = await apiJson<ServiceDetail>(`/api/v1/services/${id}`);
  if (r.kind === 'not_found') notFound();
  if (r.kind !== 'ok') return <Alert tone="error">{t('error.generic')}</Alert>;
  const s = r.data;
  const price = priceView(s, locale, tenant);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <header className="grid gap-2">
        <h1 className="text-2xl font-bold text-[var(--brand-primary-strong)]">{s.name[locale]}</h1>
        <p>{s.description[locale]}</p>
      </header>
      <Card title={t('services.price')}>
        <p className="text-xl font-semibold">{price.total}</p>
        {price.tax ? <p className="text-sm">{t('services.tax', { amount: price.tax })}</p> : null}
        <p className="mt-2">{t('services.duration', { minutes: s.durationMinutes })}</p>
        <p className="mt-2">{t('services.cancellation', { hours: s.cancellationHours })}</p>
      </Card>
      {s.location[locale] ? (
        <Card title={t('services.location')}>
          <p>{s.location[locale]}</p>
        </Card>
      ) : null}
      {s.preparation[locale] ? (
        <Card title={t('services.preparation')}>
          <p>{s.preparation[locale]}</p>
        </Card>
      ) : null}
      <Card title={t('services.providers')}>
        {s.providers.length === 0 ? (
          <p>{t('services.noProviders')}</p>
        ) : (
          <ul className="grid gap-3">
            {s.providers.map((p) => (
              <li key={p.id}>
                <p className="font-semibold">{p.displayName[locale]}</p>
                <p className="text-sm">{p.specialty[locale]}</p>
                {p.credentials.map((c, i) => (
                  <p key={i} className="text-sm">
                    ✓ {t('services.verifiedCredential', { authority: c.issuingAuthority })}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div>
        <ButtonLink href={`/book/${s.id}`}>{t('services.book')}</ButtonLink>
      </div>
    </div>
  );
}
