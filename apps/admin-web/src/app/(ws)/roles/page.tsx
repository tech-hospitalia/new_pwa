import { createTranslator, type MessageKey } from '@hl/i18n';
import { RoleToggle } from '@/components/admin-actions';
import { AdminState } from '@/lib/guard';
import { ButtonLink } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import type { Member } from '@/lib/members';
// Provider onboarding (clinician profile + credential) is a separate Phase 4 flow; only scheduler is granted here.
const GRANTABLE = ['scheduler'] as const;

export default async function RolesAdmin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  // D-7: 50 members per page (API-side order and audit); the cursor is opaque and passed through only if well formed.
  const sp = await searchParams;
  const cursor = typeof sp.cursor === 'string' && /^[A-Za-z0-9_-]{1,400}$/.test(sp.cursor) ? sp.cursor : null;
  const [r, me] = await Promise.all([
    apiJson<{ items: Member[]; nextCursor: string | null }>(`/api/v1/admin/members${cursor ? `?cursor=${cursor}` : ''}`),
    getMe(),
  ]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok') return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <h1 className="text-2xl font-bold">{t('admin.nav.roles')}</h1>
      <ul className="grid gap-3">
        {r.data.items.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white/80 p-4">
            <div>
              <p className="font-semibold">{m.name ?? <span dir="ltr">{m.userId.slice(0, 8)}…</span>}</p>
              <p className="text-sm">
                {t('admin.roles.roles')}: {m.roles.map((r) => t(`role.${r}` as MessageKey)).join(locale === 'ar' ? '، ' : ', ')}
              </p>
            </div>
            {m.userId !== me.me.user.id && !m.roles.includes('tenant_admin') ? (
              <div className="flex flex-wrap gap-2">
                {GRANTABLE.map((role) => (
                  <RoleToggle key={role} userId={m.userId} role={role} active={m.roles.includes(role)} csrfToken={me.me.csrfToken} locale={locale} />
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {r.data.nextCursor ? (
        <div>
          <ButtonLink variant="secondary" href={`/roles?cursor=${r.data.nextCursor}`}>
            {t('admin.roles.more')}
          </ButtonLink>
        </div>
      ) : null}
    </div>
  );
}
