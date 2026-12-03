import type { ServiceSummary } from '@hl/contracts';
import { createTranslator } from '@hl/i18n';
import { Alert, Button, ButtonLink, Icon } from '@hl/ui';
import { priceView } from '@hl/patient-flow';
import { apiJson, getLocale, requireTenant } from '@hl/web-bff/server';

const CATEGORY = /^[a-z0-9-]{2,40}$/;

export default async function ServicesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const sp = await searchParams;
  const category = typeof sp.category === 'string' && CATEGORY.test(sp.category) ? sp.category : '';
  const q = typeof sp.q === 'string' ? sp.q.trim().slice(0, 60) : '';

  const all = await apiJson<{ items: ServiceSummary[] }>('/api/v1/services');
  const qs = new URLSearchParams({ ...(category ? { category } : {}), ...(q ? { q } : {}) }).toString();
  const filtered = qs ? await apiJson<{ items: ServiceSummary[] }>(`/api/v1/services?${qs}`) : all;
  const categories = all.kind === 'ok' ? [...new Set(all.data.items.map((s) => s.category))].sort() : [];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <header>
        <h1 className="text-2xl font-bold">{t('services.title')}</h1>
        <p className="mt-1">{t('services.lead')}</p>
      </header>

      <form method="get" role="search" className="grid gap-3 rounded-2xl border border-black/10 p-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
        <div className="grid gap-1">
          <label htmlFor="q" className="font-medium">
            {t('services.search')}
          </label>
          <input id="q" name="q" defaultValue={q} maxLength={60} className="min-h-11 w-full min-w-0 rounded-lg border-2 border-black/30 px-3" />
        </div>
        <div className="grid gap-1">
          <label htmlFor="category" className="font-medium">
            {t('services.filterCategory')}
          </label>
          <select id="category" name="category" defaultValue={category} className="min-h-11 w-full min-w-0 rounded-lg border-2 border-black/30 px-3">
            <option value="">{t('services.filterAll')}</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit">{t('services.searchButton')}</Button>
      </form>

      {filtered.kind !== 'ok' ? (
        <Alert tone="error">{t('error.generic')}</Alert>
      ) : filtered.data.items.length === 0 ? (
        <Alert tone="info">{t('services.empty')}</Alert>
      ) : (
        <ul className="grid gap-3" aria-label={t('services.title')}>
          {filtered.data.items.map((s) => {
            const price = priceView(s, locale, tenant);
            return (
              // Reference: stacked rounded cards with a pale icon tile, title, subtitle and a direction affordance.
              <li key={s.id} data-testid="service-card" className="flex flex-wrap items-center gap-4 rounded-2xl border border-black/10 bg-white p-4 shadow-sm">
                <span data-testid="service-icon" className="grid size-12 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand-primary-strong)]">
                  <Icon name="services" className="size-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-semibold text-[var(--brand-primary-strong)]">{s.name[locale]}</h2>
                  <p className="text-sm">
                    {t('services.duration', { minutes: s.durationMinutes })} · {s.location[locale]}
                  </p>
                  <p className="font-semibold">
                    {price.total}
                    {price.tax ? <span className="ms-2 text-sm font-normal">{t('services.tax', { amount: price.tax })}</span> : null}
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <ButtonLink href={`/book/${s.id}`}>{t('services.book')}</ButtonLink>
                  <ButtonLink variant="secondary" href={`/services/${s.id}`}>
                    {t('services.details')}
                    <span className="sr-only"> — {s.name[locale]}</span>
                    <Icon name="chevron" className="ms-1 inline size-4" />
                  </ButtonLink>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
