'use client';

import { useEffect, useState } from 'react';
import type { PrivacyRequest } from '@hl/contracts';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { apiSend, errorMessage, useServerAction } from '@hl/web-bff/client';

/** F10: download own data (attachment, never cached) and request deletion (confirmed; one open request at a time). */
export function PrivacyTools({ latest, csrfToken, locale }: { latest: PrivacyRequest | null; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (confirm) document.getElementById('privacy-confirm')?.focus();
  }, [confirm]);
  const open = latest && latest.status !== 'closed';
  return (
    <div className="grid gap-4">
      <p>{t('privacy.exportHelp')}</p>
      <div>
        <a href="/api/v1/patients/me/export" download className="inline-flex min-h-11 items-center rounded-lg border-2 border-[var(--brand-primary-strong)] px-4 font-semibold text-[var(--brand-primary-strong)]">
          {t('privacy.export')}
        </a>
      </div>
      <p>{t('privacy.erasureHelp')}</p>
      <div role="status" data-testid="privacy-status">
        {latest ? (
          <p>
            {t(`privacy.status.${latest.status}` as MessageKey)}
            {latest.resolution ? ` — ${t(`privacy.resolution.${latest.resolution}` as MessageKey)}` : ''}
          </p>
        ) : null}
      </div>
      {!open ? (
        <div>
          <Button variant="secondary" disabled={pending} onClick={() => setConfirm(true)}>
            {t('privacy.requestErasure')}
          </Button>
        </div>
      ) : null}
      {confirm ? (
        <div role="group" aria-label={t('privacy.confirmYes')} className="grid gap-3 rounded-xl border border-amber-700/40 bg-amber-50 p-3">
          <p>{t('privacy.confirm')}</p>
          <div className="flex flex-wrap gap-3">
            <Button
              id="privacy-confirm"
              disabled={pending}
              onClick={async () => {
                setError(null);
                const r = await run(() => apiSend('POST', '/api/v1/patients/me/erasure-requests', {}, { csrfToken }));
                setConfirm(false);
                if (!r.ok) setError(errorMessage(t, r.code));
              }}
            >
              {t('privacy.confirmYes')}
            </Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              {t('privacy.cancel')}
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <Alert tone="error">{error}</Alert>
      ) : null}
    </div>
  );
}
