'use client';

import { useState } from 'react';
import { createTranslator, type Locale } from '@hl/i18n';
import { Alert } from '@hl/ui';
import { apiSend, useServerAction } from '@hl/web-bff/client';

/**
 * GAP-03 (legacy LEG-NOTIF-001/002): mark one own in-app update as read. The button is described by the update's text, and
 * focus moves to the list heading afterwards because this button disappears.
 */
export function MarkRead({ id, describedBy, focusAfter, csrfToken, locale }: { id: string; describedBy: string; focusAfter: string; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <button
        type="button"
        disabled={pending}
        aria-describedby={describedBy}
        className="min-h-11 rounded-lg px-2 text-sm font-semibold text-[var(--brand-primary-strong)] underline underline-offset-4"
        onClick={async () => {
          setFailed(false);
          const r = await run(() => apiSend('POST', `/api/v1/notifications/${id}/read`, {}, { csrfToken }));
          if (!r.ok) return setFailed(true);
          document.getElementById(focusAfter)?.focus();
        }}
      >
        {t('notifications.markRead')}
      </button>
      {failed ? <Alert tone="error">{t('notifications.markError')}</Alert> : null}
    </>
  );
}
