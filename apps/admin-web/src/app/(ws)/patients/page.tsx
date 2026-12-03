import { createTranslator } from '@hl/i18n';
import { getLocale, getMe, requireTenant } from '@hl/web-bff/server';
import { PatientSearch } from '@hl/web-bff/patient-search';

/** D-23/D-34: a tenant admin finds a patient by name (whole tenant, names only, audited). The API decides who may search. */
export default async function PatientsAdmin() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const me = await getMe();
  if (me.kind !== 'ok') return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <header>
        <h1 className="text-2xl font-semibold">{t('patients.search.title')}</h1>
        <p className="mt-1 text-sm">{t('patients.search.adminHelp')}</p>
      </header>
      <PatientSearch endpoint="/api/v1/admin/patients/search" csrfToken={me.me.csrfToken} locale={locale} country={tenant.country} />
    </div>
  );
}
