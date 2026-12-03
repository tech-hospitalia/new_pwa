import { createTranslator, formatDate } from '@hl/i18n';
import { Alert, ButtonLink, Card } from '@hl/ui';
import type { ConsentState, NotificationPreferences, PrivacyRequest } from '@hl/contracts';
import { ConsentForm } from '@/components/consent-form';
import { NotificationPreferencesForm } from '@/components/notification-preferences';
import { PrivacyTools } from '@/components/privacy-tools';
import { EditProfile } from '@/components/edit-profile';
import { CreateProfileForm } from '@/components/create-profile-form';
import { apiJson, getLocale, getMe, requireTenant } from '@hl/web-bff/server';

export default async function ProfilePage() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();

  if (me.kind === 'anonymous') {
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">{t('profile.title')}</h1>
        <Alert tone="warning">{t('error.unauthenticated')}</Alert>
        <div>
          <ButtonLink href="/api/v1/auth/login?returnTo=/profile">{t('auth.signIn')}</ButtonLink>
        </div>
      </div>
    );
  }
  if (me.kind === 'error') return <Alert tone="error">{t('error.generic')}</Alert>;

  const p = me.me.patient;
  const canHaveProfile = me.me.user.roles.includes('patient');
  const consent = p ? await apiJson<ConsentState>('/api/v1/consents/me') : null;
  const prefs = p ? await apiJson<NotificationPreferences>('/api/v1/notifications/preferences') : null;
  const requests = p ? await apiJson<{ items: PrivacyRequest[] }>('/api/v1/patients/me/erasure-requests') : null;
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">{t('profile.title')}</h1>
      <p data-testid="signed-in">{t('auth.signedInAs')}</p>
      {p ? (
        <Card>
          <p className="text-xl font-semibold" data-testid="patient-name">
            {p.givenName} {p.familyName}
          </p>
          <p>{t('profile.memberSince', { date: formatDate(p.createdAt, locale, tenant.country, tenant.timezone) })}</p>
          <div className="mt-3">
            <EditProfile
              profile={{ givenName: p.givenName, familyName: p.familyName, preferredLocale: p.preferredLocale, version: p.version }}
              csrfToken={me.me.csrfToken}
              locale={locale}
            />
          </div>
        </Card>
      ) : null}
      {p && consent?.kind === 'ok' ? (
        <Card>
          <ConsentForm initial={consent.data} csrfToken={me.me.csrfToken} locale={locale} />
        </Card>
      ) : null}
      {p && prefs?.kind === 'ok' ? (
        <Card title={t('prefs.title')}>
          <NotificationPreferencesForm initial={prefs.data} csrfToken={me.me.csrfToken} locale={locale} />
        </Card>
      ) : null}
      {p && requests?.kind === 'ok' ? (
        <Card title={t('privacy.title')}>
          <PrivacyTools latest={requests.data.items[0] ?? null} csrfToken={me.me.csrfToken} locale={locale} />
        </Card>
      ) : null}
      {p ? null : canHaveProfile ? (
        <Card>
          <p className="mb-4">{t('profile.empty')}</p>
          <CreateProfileForm csrfToken={me.me.csrfToken} locale={locale} />
        </Card>
      ) : (
        <Alert tone="info">{t('profile.empty')}</Alert>
      )}
    </div>
  );
}
