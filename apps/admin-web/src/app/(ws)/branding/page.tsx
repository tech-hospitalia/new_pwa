import type { AdminConfigView } from '@hl/contracts';
import { createTranslator, dateTime, type MessageKey } from '@hl/i18n';
import { Card, StatusBadge } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { ConfigEditor, RollbackButton } from '@/components/config-editor';
import { AdminState } from '@/lib/guard';

/** F01: tenant branding and settings — draft, preview with contrast report, publish, history and rollback. */
export default async function BrandingAdmin() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const [r, me] = await Promise.all([apiJson<AdminConfigView>('/api/v1/admin/config'), getMe()]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok') return null;
  const fmt = { country: tenant.country, timezone: tenant.timezone, currency: tenant.currency };
  const { published, versions } = r.data;
  const draft = versions.find((v) => v.status === 'draft') ?? null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">{t('admin.nav.branding')}</h1>
      <p>{t('admin.config.published', { version: published.version })}</p>
      <ConfigEditor key={draft?.id ?? 'none'} draft={draft} publishedVersion={published.version} csrfToken={me.me.csrfToken} locale={locale} />
      <Card title={t('admin.config.history')}>
        <ul className="grid gap-2" data-testid="config-history">
          {versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/10 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold">v{v.version}</span>
                <StatusBadge label={t(`admin.config.status.${v.status}` as MessageKey)} />
                <span>{v.branding.displayName[locale]}</span>
                <span className="text-sm">{dateTime(v.publishedAt ?? v.createdAt, locale, fmt)}</span>
              </div>
              {v.status === 'archived' ? (
                <RollbackButton id={v.id} publishedVersion={published.version} csrfToken={me.me.csrfToken} locale={locale} label={t('admin.config.rollback')} />
              ) : null}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
