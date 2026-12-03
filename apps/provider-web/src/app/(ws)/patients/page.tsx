import { createTranslator } from '@hl/i18n';
import { Alert, ButtonLink } from '@hl/ui';
import { getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { PatientSearch } from '@hl/web-bff/patient-search';

/** D-23/D-34: a clinician finds one of their own patients by name (care relationships only, enforced by the API and RLS). */
export default async function ProviderPatients() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  if (me.kind !== 'ok') {
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-bold">{t('patients.search.title')}</h1>
        <Alert tone="warning">{t('error.unauthenticated')}</Alert>
        <div>
          <ButtonLink href="/api/v1/auth/login?returnTo=/patients">{t('auth.signIn')}</ButtonLink>
        </div>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <header>
        <h1 className="text-2xl font-bold">{t('patients.search.title')}</h1>
        <p className="mt-1 text-sm">{t('patients.search.providerHelp')}</p>
      </header>
      <PatientSearch endpoint="/api/v1/provider/patients/search" csrfToken={me.me.csrfToken} locale={locale} country={tenant.country} />
    </div>
  );
}
