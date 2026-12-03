import { createTranslator, type Locale } from '@hl/i18n';
import { Alert, ButtonLink } from '@hl/ui';
import type { Fetched } from '@hl/web-bff/server';

/** Renders the right state for non-OK admin API results (sign-in, not an admin, error). */
export function AdminState({ r, locale }: { r: Exclude<Fetched<unknown>, { kind: 'ok' }>; locale: Locale }) {
  const t = createTranslator(locale);
  if (r.kind === 'anonymous')
    return (
      <div className="grid gap-4">
        <Alert tone="warning">{t('error.unauthenticated')}</Alert>
        <div>
          <ButtonLink href="/api/v1/auth/login?returnTo=/">{t('auth.signIn')}</ButtonLink>
        </div>
      </div>
    );
  if (r.kind === 'forbidden') return <Alert tone="warning">{t('admin.notAdmin')}</Alert>;
  return <Alert tone="error">{t('error.generic')}</Alert>;
}
