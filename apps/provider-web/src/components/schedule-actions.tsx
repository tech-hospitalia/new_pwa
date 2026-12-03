'use client';

import { useState } from 'react';
import { createTranslator, type Locale } from '@hl/i18n';
import { Button, ConfirmPanel } from '@hl/ui';
import { apiSend, errorMessage, useServerAction } from '@hl/web-bff/client';

/**
 * Check-in and no-show for one confirmed appointment. W-15: busy while the write is in flight and refreshed in place (no full reload),
 * so neither can be sent twice. W-4: "missed" is terminal, so it asks first.
 */
export function ScheduleActions({ id, version, csrfToken, locale }: { id: string; version: number; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmNoShow, setConfirmNoShow] = useState(false);
  async function act(path: 'check-in' | 'no-show') {
    setMsg(null);
    const r = await run(() => apiSend('POST', `/api/v1/provider/appointments/${id}/${path}`, { version }, { csrfToken }));
    if (!r.ok) {
      setConfirmNoShow(false);
      setMsg(errorMessage(t, r.code));
    }
  }
  return (
    <>
      <Button variant="secondary" disabled={pending} onClick={() => act('check-in')}>
        {t('provider.checkIn')}
      </Button>
      <Button variant="ghost" disabled={pending || confirmNoShow} onClick={() => setConfirmNoShow(true)}>
        {t('provider.noShow')}
      </Button>
      {confirmNoShow ? (
        <ConfirmPanel
          label={t('provider.noShow')}
          text={t('provider.noShowConfirm')}
          confirmLabel={t('provider.noShowYes')}
          cancelLabel={t('provider.noShowKeep')}
          busy={pending}
          onConfirm={() => act('no-show')}
          onCancel={() => setConfirmNoShow(false)}
        />
      ) : null}
      {msg ? (
        <p role="alert" className="w-full text-sm text-red-800">
          {msg}
        </p>
      ) : null}
    </>
  );
}
