import type { Branch } from '@hl/contracts';
import { createTranslator, type MessageKey } from '@hl/i18n';
import { Card, StatusBadge } from '@hl/ui';
import { CredentialDecision } from '@/components/admin-actions';
import { AddCredentialForm, LinkLoginForm, OnboardForm } from '@/components/provider-onboarding';
import { WorkingHoursForm } from '@/components/working-hours';
import { AdminState } from '@/lib/guard';
import { membersWithRole } from '@/lib/members';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

interface Cred { id: string; type: string; issuingAuthority: string; reference: string; validUntil: string | null; status: string }
interface Prov { id: string; displayName: { ar: string; en: string }; status: string; hasLogin: boolean; userId: string | null; credentials: Cred[]; availability: { weekday: number; startMinute: number; endMinute: number; validFrom: string; validUntil: string | null; branchId: string }[]; availabilityVersion: string }

export default async function ProvidersAdmin() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const [r, m, me, br] = await Promise.all([
    apiJson<{ items: Prov[] }>('/api/v1/admin/providers'),
    membersWithRole('provider'),
    getMe(),
    apiJson<{ items: Branch[] }>('/api/v1/admin/branches'),
  ]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok' || m.kind !== 'ok') return null;
  // D-22: working periods can be placed at any active branch.
  const branches = br.kind === 'ok' ? br.data.items.filter((b) => b.status === 'active') : [];
  const linked = new Set(r.data.items.map((p) => p.userId).filter(Boolean));
  // Members holding the clinician role without a clinician profile (opaque ids: staff have no patient profile name).
  const candidates = m.data.items
    .filter((x) => x.roles.includes('provider') && !linked.has(x.userId))
    .map((x) => ({ userId: x.userId, label: x.name ?? t('admin.onboard.memberLabel', { id: x.userId.slice(0, 8) }) }));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">{t('admin.nav.providers')}</h1>
      <ul className="grid gap-3">
        {r.data.items.map((p) => (
          <li key={p.id} className="grid gap-2 rounded-2xl border border-black/10 bg-white/80 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <p className="font-semibold">{p.displayName[locale]}</p>
              <StatusBadge label={t(`admin.providers.status.${p.status}` as MessageKey)} />
            </div>
            {!p.hasLogin ? <LinkLoginForm providerId={p.id} candidates={candidates} csrfToken={me.me.csrfToken} locale={locale} /> : null}
            {p.credentials.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center gap-3">
                <p className="text-sm">
                  {t('admin.providers.credential')}: {c.issuingAuthority} · <span dir="ltr">{c.reference}</span> · {t(`admin.providers.credStatus.${c.status}` as MessageKey)}
                </p>
                {c.status !== 'verified' ? <CredentialDecision providerId={p.id} credentialId={c.id} type={c.type} reference={c.reference} validUntil={c.validUntil} csrfToken={me.me.csrfToken} locale={locale} /> : null}
              </div>
            ))}
            <AddCredentialForm providerId={p.id} csrfToken={me.me.csrfToken} locale={locale} />
            <WorkingHoursForm providerId={p.id} rules={p.availability} version={p.availabilityVersion} branches={branches} csrfToken={me.me.csrfToken} locale={locale} />
          </li>
        ))}
      </ul>
      <Card title={t('admin.onboard.title')}>
        <OnboardForm candidates={candidates} csrfToken={me.me.csrfToken} locale={locale} />
      </Card>
    </div>
  );
}
