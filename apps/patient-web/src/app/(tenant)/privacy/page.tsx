import { createTranslator } from '@hl/i18n';
import { Alert } from '@hl/ui';
import { getLocale, requireTenant } from '@hl/web-bff/server';

/** Placeholder: tenant-specific legal text requires counsel review before any real use (risk R-07). */
export default async function PrivacyPage() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">{t('footer.privacy')}</h1>
      <p>
        <span dir="ltr">v{tenant.branding.legal.privacyVersion}</span>
      </p>
      <Alert tone="warning">
        {locale === 'ar'
          ? 'مسودة — بانتظار المراجعة القانونية. لا تستخدم لرعاية مرضى حقيقيين.'
          : 'Draft — pending legal review. Not for use with real patients.'}
      </Alert>
    </div>
  );
}
