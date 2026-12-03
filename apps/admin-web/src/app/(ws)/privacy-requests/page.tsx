import type { PrivacyRequest } from '@hl/contracts';
import { createTranslator, dateTime, type MessageKey } from '@hl/i18n';
import { Alert, StatusBadge } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { PrivacyRequestActions } from '@/components/privacy-actions';
import { AdminState } from '@/lib/guard';

type Item = PrivacyRequest & { patient: { givenName: string; familyName: string } };

/** F10 requests: identity, status and dates only. Deletion itself follows the runbook after counsel review. */
export default async function PrivacyRequestsAdmin() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const [r, me] = await Promise.all([apiJson<{ items: Item[] }>('/api/v1/admin/privacy-requests'), getMe()]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok') return null;
  const fmt = { country: tenant.country, timezone: tenant.timezone, currency: tenant.currency };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">{t('admin.nav.privacy')}</h1>
      <Alert tone="info">{t('admin.privacy.runbook')}</Alert>
      {r.data.items.length === 0 ? <p>{t('admin.privacy.empty')}</p> : null}
      <ul className="grid gap-2" data-testid="admin-privacy">
        {r.data.items.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white/80 p-4">
            <div className="grid gap-1">
              <p className="font-semibold">
                {x.patient.givenName} {x.patient.familyName}
              </p>
              <p className="text-sm">{dateTime(x.createdAt, locale, fmt)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge label={t(`privacy.status.${x.status}` as MessageKey)} />
              {x.status !== 'closed' ? <PrivacyRequestActions id={x.id} status={x.status} csrfToken={me.me.csrfToken} locale={locale} /> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
