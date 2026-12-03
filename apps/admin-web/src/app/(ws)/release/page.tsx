import type { ReleaseView } from '@hl/contracts';
import { createTranslator, formatDate } from '@hl/i18n';
import { Alert, ButtonLink, Card } from '@hl/ui';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { AcceptRelease, AcceptedNote } from '@/components/release-accept';
import { AdminState } from '@/lib/guard';

/**
 * D-24 "Licence and release": the clinical owner accepts the release under review against their own verified, in-date licence.
 * Tenant admins see it read-only. The API decides every state; this page only renders it.
 */
export default async function ReleasePage() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const [r, me] = await Promise.all([apiJson<ReleaseView>('/api/v1/admin/release'), getMe()]);
  if (r.kind !== 'ok') return <AdminState r={r} locale={locale} />;
  if (me.kind !== 'ok') return null;
  const v = r.data;
  const fmt = { country: tenant.country, timeZone: tenant.timezone };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <header>
        <h1 className="text-2xl font-semibold">{t('release.title')}</h1>
        <p className="mt-1 text-sm">{t('release.subtitle')}</p>
      </header>
      {v.blockedBy === 'ROLE' ? null : (
        <Card title={t('release.licence')}>
          <p data-testid="licence-status">
            {v.licence && v.blockedBy !== 'LICENCE'
              ? v.licence.validUntil
                ? t('release.licence.valid', { date: formatDate(`${v.licence.validUntil}T12:00:00Z`, locale, fmt.country, fmt.timeZone) })
                : t('release.licence.validOpen')
              : t('release.licence.invalid')}
          </p>
        </Card>
      )}
      {!v.release ? (
        <p>{t('release.none')}</p>
      ) : (
        <Card title={t('release.underReview')}>
          <div className="grid gap-3">
            <p>
              <span className="font-medium">{t('release.id')}: </span>
              <span data-testid="release-id" dir="ltr">
                {v.release.id}
              </span>
            </p>
            <p>{v.release.summary[locale]}</p>
            <h2 className="text-lg font-semibold">{t('release.blockers')}</h2>
            {v.release.blockers.length === 0 ? (
              <p>{t('release.noBlockers')}</p>
            ) : (
              <ul data-testid="release-blockers" className="grid list-disc gap-1 ps-5">
                {v.release.blockers.map((b) => (
                  <li key={b.id}>
                    <span dir="ltr">{b.id}</span> — {b.title[locale]}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}
      {v.acceptance ? <AcceptedNote acceptedAt={v.acceptance.acceptedAt} locale={locale} country={fmt.country} timeZone={fmt.timeZone} /> : null}
      {v.blockedBy === 'ROLE' ? <p>{t('release.roleOnly')}</p> : null}
      {v.blockedBy === 'LICENCE' ? <Alert tone="warning">{t('error.LICENCE_NOT_VALID')}</Alert> : null}
      {v.blockedBy === 'STEP_UP' ? (
        <div className="grid gap-3">
          <Alert tone="warning">{t('error.STEP_UP_REQUIRED')}</Alert>
          <div>
            <ButtonLink href="/api/v1/auth/login?returnTo=/release">{t('release.signInAgain')}</ButtonLink>
          </div>
        </div>
      ) : null}
      {v.canAccept && v.release ? (
        <AcceptRelease
          // W-2: a different release or statement is a new confirmation, never a carried-over tick.
          key={`${v.release.id}:${v.statementVersion}`}
          releaseId={v.release.id}
          statementVersion={v.statementVersion}
          csrfToken={me.me.csrfToken}
          locale={locale}
          country={fmt.country}
          timeZone={fmt.timeZone}
        />
      ) : null}
    </div>
  );
}
