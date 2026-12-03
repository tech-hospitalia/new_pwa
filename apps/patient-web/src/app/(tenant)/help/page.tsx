import { createTranslator } from '@hl/i18n';
import { Card } from '@hl/ui';
import { getLocale, requireTenant } from '@hl/web-bff/server';

export default async function HelpPage() {
  const tenant = await requireTenant();
  const locale = await getLocale(tenant.branding.defaultLocale);
  const t = createTranslator(locale, tenant.country);
  const { email, phone } = tenant.branding.supportContact;
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-bold">{t('help.title')}</h1>
      <Card title={t('home.emergency')}>
        <p>{tenant.branding.emergencyNotice[locale]}</p>
      </Card>
      <Card>
        {email ? <p><a className="underline" href={`mailto:${email}`} dir="ltr">{email}</a></p> : null}
        {phone ? <p><a className="underline" href={`tel:${phone}`} dir="ltr">{phone}</a></p> : null}
      </Card>
    </div>
  );
}
