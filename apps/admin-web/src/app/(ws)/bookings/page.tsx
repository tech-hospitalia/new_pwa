import { createTranslator, dateTime, type MessageKey } from '@hl/i18n';
import { Alert, Button, ButtonLink, StatusBadge } from '@hl/ui';
import { AdminState } from '@/lib/guard';
import { apiJson, getLocale, requireTenant } from '@hl/web-bff/server';

interface Row { id: string; status: string; startsAt: string; service: { ar: string; en: string }; provider: { ar: string; en: string }; patient: { givenName: string; familyName: string } }

/** Statuses the admin bookings API accepts as a filter (apps/api admin.controller.ts). */
const STATUSES = ['slot_held', 'confirmed', 'checked_in', 'cancelled', 'no_show', 'expired', 'completed'] as const;

/** Booking queue: existing API, server-side status filter and cursor pagination; no client-side data or fake rows. */
export default async function BookingsAdmin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const sp = await searchParams;
  const cursor = typeof sp.cursor === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(sp.cursor) ? sp.cursor : null;
  const status = (STATUSES as readonly string[]).includes(sp.status ?? '') ? sp.status! : '';
  const qs = new URLSearchParams({ ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) }).toString();
  const r = await apiJson<{ items: Row[]; nextCursor: string | null }>(`/api/v1/admin/bookings${qs ? `?${qs}` : ''}`);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  const fmt = { country: tenant.country, timezone: tenant.timezone, currency: tenant.currency };
  const next = r.data.nextCursor ? `/bookings?${new URLSearchParams({ ...(status ? { status } : {}), cursor: r.data.nextCursor })}` : null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <header className="grid gap-1">
        <h1>{t('admin.nav.bookings')}</h1>
        <p className="text-[var(--admin-muted)]">{t('admin.bookings.subtitle')}</p>
      </header>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <label htmlFor="status" className="font-medium">
            {t('admin.bookings.filterStatus')}
          </label>
          <select id="status" name="status" defaultValue={status} data-testid="bookings-status" className="min-h-11 rounded-lg border-2 border-black/30 bg-[var(--admin-surface)] px-3">
            <option value="">{t('admin.bookings.allStatuses')}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}` as MessageKey)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" data-testid="bookings-apply">
          {t('admin.bookings.apply')}
        </Button>
      </form>
      {r.data.items.length === 0 ? (
        <div data-testid="bookings-empty">
          <Alert tone="info">{t('admin.bookings.empty')}</Alert>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[var(--admin-border)] bg-[var(--admin-surface)]">
          <table className="w-full min-w-[40rem] border-collapse text-start">
            <caption className="px-4 py-3 text-start text-sm text-[var(--admin-muted)]">{t('admin.bookings.caption')}</caption>
            <thead>
              <tr className="border-b border-[var(--admin-border)] bg-[var(--admin-table-head)]">
                <th scope="col" className="px-4 py-3 text-start font-medium">{t('book.when')}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t('nav.services')}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t('book.provider')}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t('provider.patient')}</th>
                <th scope="col" className="px-4 py-3 text-start font-medium">{t('admin.bookings.status')}</th>
              </tr>
            </thead>
            <tbody>
              {r.data.items.map((b) => (
                <tr key={b.id} className="border-b border-[var(--admin-border)] last:border-b-0" data-testid="booking-row" data-status={b.status}>
                  <td className="px-4 py-3">{dateTime(b.startsAt, locale, fmt)}</td>
                  <td className="px-4 py-3">{b.service[locale]}</td>
                  <td className="px-4 py-3">{b.provider[locale]}</td>
                  <td className="px-4 py-3">{b.patient.givenName} {b.patient.familyName}</td>
                  <td className="px-4 py-3"><StatusBadge label={t(`status.${b.status}` as MessageKey)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next ? (
        <div>
          <ButtonLink variant="secondary" href={next}>{t('admin.bookings.more')}</ButtonLink>
        </div>
      ) : null}
    </div>
  );
}
