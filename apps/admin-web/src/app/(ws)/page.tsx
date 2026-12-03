import { redirect } from 'next/navigation';
import { createTranslator, type MessageKey } from '@hl/i18n';
import { Card } from '@hl/ui';
import { homeHref } from '@hl/web-bff/admin-nav';
import { AdminState } from '@/lib/guard';
import { ADMIN_NAV } from '@/lib/nav';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

interface Metrics {
  bookingsLast30DaysByStatus: Record<string, number>;
  activeServices: number;
  approvedProviders: number;
  patients: number;
}

export default async function Dashboard() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const r = await apiJson<Metrics>('/api/v1/admin/metrics');
  if (r.kind === 'forbidden') {
    // D-46: a signed-in role without the dashboard (e.g. a clinical supervisor) goes to the first page it can open.
    const me = await getMe();
    const home = me.kind === 'ok' ? homeHref(ADMIN_NAV, me.me.user.roles) : null;
    if (home && home !== '/') redirect(home);
  }
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  const m = r.data;
  const nf = new Intl.NumberFormat(`${locale}-${tenant.country}`);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">{t('admin.nav.dashboard')}</h1>
      <div className="grid gap-4 sm:grid-cols-3">
        {(
          [
            ['admin.metrics.services', m.activeServices],
            ['admin.metrics.providers', m.approvedProviders],
            ['admin.metrics.patients', m.patients],
          ] as const
        ).map(([k, v]) => (
          <Card key={k}>
            <p className="text-sm">{t(k)}</p>
            <p className="text-3xl font-bold" data-testid={k}>
              {nf.format(v)}
            </p>
          </Card>
        ))}
      </div>
      <Card title={t('admin.metrics.bookings')}>
        <ul className="grid gap-1">
          {Object.entries(m.bookingsLast30DaysByStatus).map(([s, n]) => (
            <li key={s}>
              {t(`status.${s}` as MessageKey)}: {nf.format(n)}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
