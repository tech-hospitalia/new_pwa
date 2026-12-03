import type { Domain } from '@hl/contracts';
import { createTranslator, type MessageKey } from '@hl/i18n';
import { Alert, Card, StatusBadge } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { ClaimDomainForm, DomainActions } from '@/components/domain-actions';
import { AdminState } from '@/lib/guard';

/** F01 domains: claim, DNS TXT proof of ownership, verify, revoke. Pending and revoked domains never serve the tenant. */
export default async function DomainsAdmin() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const [r, me] = await Promise.all([apiJson<{ items: Domain[] }>('/api/v1/admin/domains'), getMe()]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok') return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">{t('admin.nav.domains')}</h1>
      <Alert tone="info">{t('admin.domains.tlsNote')}</Alert>
      <ul className="grid gap-2" data-testid="admin-domains">
        {r.data.items.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white/80 p-4">
            <div className="grid gap-1">
              <p className="font-semibold" dir="ltr">
                {d.hostname}
              </p>
              <p className="text-sm">
                {t(`admin.domains.surface.${d.surface}` as MessageKey)}
                {d.isPrimary ? ` · ${t('admin.domains.primary')}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge label={t(`admin.domains.status.${d.status}` as MessageKey)} />
              <DomainActions id={d.id} status={d.status} isPrimary={d.isPrimary} csrfToken={me.me.csrfToken} locale={locale} />
            </div>
          </li>
        ))}
      </ul>
      <Card title={t('admin.domains.claim')}>
        <ClaimDomainForm csrfToken={me.me.csrfToken} locale={locale} />
      </Card>
    </div>
  );
}
