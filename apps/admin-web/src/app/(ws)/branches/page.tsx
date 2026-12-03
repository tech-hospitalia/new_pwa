import type { Branch } from '@hl/contracts';
import { createTranslator } from '@hl/i18n';
import { Card, StatusBadge } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { BranchStatusAction, CreateBranchForm } from '@/components/branches';
import { AdminState } from '@/lib/guard';

/** D-22 branches/clinics: list, add, deactivate or reactivate. The default branch always stays active. */
export default async function BranchesAdmin() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const [r, me] = await Promise.all([apiJson<{ items: Branch[] }>('/api/v1/admin/branches'), getMe()]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok') return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <header>
        <h1 className="text-2xl font-semibold">{t('admin.nav.branches')}</h1>
        <p className="mt-1 text-sm">{t('admin.branches.subtitle')}</p>
      </header>
      <ul className="grid gap-2" aria-label={t('admin.nav.branches')}>
        {r.data.items.map((b) => (
          <li key={b.id} data-testid="branch-row" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white p-4">
            <div className="grid gap-1">
              <p className="font-semibold">{b.name[locale]}</p>
              <p className="text-sm" dir="ltr">
                {b.code}
              </p>
              {b.address[locale] ? <p className="text-sm">{b.address[locale]}</p> : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {b.isDefault ? <StatusBadge label={t('admin.branches.default')} /> : null}
              <StatusBadge label={t(b.status === 'active' ? 'admin.branches.status.active' : 'admin.branches.status.inactive')} />
              {b.isDefault ? null : <BranchStatusAction branch={b} csrfToken={me.me.csrfToken} locale={locale} />}
            </div>
          </li>
        ))}
      </ul>
      <Card title={t('admin.branches.add')}>
        <CreateBranchForm csrfToken={me.me.csrfToken} locale={locale} />
      </Card>
    </div>
  );
}
