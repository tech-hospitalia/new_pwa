import { createTranslator } from '@hl/i18n';
import { Card } from '@hl/ui';
import { CreateServiceForm, ServiceToggle } from '@/components/admin-actions';
import { money } from '@hl/i18n';
import { AdminState } from '@/lib/guard';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

interface Svc { id: string; code: string; name: { ar: string; en: string }; status: 'active' | 'inactive'; priceMinor: number; currency: string; durationMinutes: number; version: number }
interface Prov { id: string; displayName: { ar: string; en: string }; status: string }

export default async function ServicesAdmin() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const [r, p, me] = await Promise.all([apiJson<{ items: Svc[] }>('/api/v1/admin/services'), apiJson<{ items: Prov[] }>('/api/v1/admin/providers'), getMe()]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok' || p.kind !== 'ok') return null;
  const fmt = { country: tenant.country, timezone: tenant.timezone, currency: tenant.currency };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">{t('admin.nav.services')}</h1>
      <ul className="grid gap-2" data-testid="admin-services">
        {r.data.items.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white/80 p-4">
            <div>
              <p className="font-semibold">{s.name[locale]}</p>
              <p className="text-sm" dir="ltr">
                {s.code}
              </p>
              <p className="text-sm">
                {money(s.priceMinor, s.currency, locale, fmt)} · {t('services.duration', { minutes: s.durationMinutes })} · {t(`admin.services.status.${s.status}`)}
              </p>
            </div>
            <ServiceToggle id={s.id} version={s.version} active={s.status === 'active'} csrfToken={me.me.csrfToken} locale={locale} />
          </li>
        ))}
      </ul>
      <Card>
        <CreateServiceForm
          providers={p.data.items.filter((x) => x.status === 'approved').map((x) => ({ id: x.id, name: x.displayName[locale] }))}
          csrfToken={me.me.csrfToken}
          locale={locale}
        />
      </Card>
    </div>
  );
}
