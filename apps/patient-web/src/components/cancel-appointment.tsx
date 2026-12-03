'use client';

import { useRef, useState } from 'react';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { newIdempotencyKey, readAppointment, sendReconciled } from '@hl/web-bff/client';

/** Native <dialog>: focus is trapped and restored by the browser; Escape closes it. */
export function CancelAppointment({ id, version, csrfToken, locale }: { id: string; version: number; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  // One key for this cancellation intent (in memory only): a retry after a lost response replays, never repeats.
  const idem = useRef(newIdempotencyKey());

  async function cancel() {
    setBusy(true);
    setError(null);
    const r = await sendReconciled('POST', `/api/v1/appointments/${id}/cancel`, { version, reason: 'patient_request' }, { csrfToken, idempotencyKey: idem.current });
    if (r.ok) return window.location.reload();
    if (r.uncertain || r.code === 'STALE_VERSION') {
      const now = await readAppointment<{ status: string }>(id);
      if (now?.status === 'cancelled') return window.location.reload();
    }
    setBusy(false);
    if (r.uncertain) return setError('book.uncertain');
    const key = `error.${r.code}` as MessageKey;
    setError(r.code && t(key) !== key ? key : 'error.generic');
  }

  return (
    <>
      <Button variant="secondary" onClick={() => dialog.current?.showModal()}>
        {t('appointments.cancel')}
      </Button>
      <dialog ref={dialog} aria-labelledby="cancel-title" className="m-auto max-w-md rounded-2xl p-6 backdrop:bg-black/50">
        <h2 id="cancel-title" className="text-xl font-semibold">
          {t('appointments.cancelConfirmTitle')}
        </h2>
        <p className="mt-2">{t('appointments.cancelConfirmBody')}</p>
        {error ? (
          <div className="mt-3">
            <Alert tone="error">{t(error)}</Alert>
          </div>
        ) : null}
        <div className="mt-5 flex flex-wrap gap-3">
          <Button onClick={() => dialog.current?.close()} autoFocus>
            {t('appointments.cancelKeep')}
          </Button>
          <Button variant="secondary" onClick={cancel} disabled={busy}>
            {t('appointments.cancelYes')}
          </Button>
        </div>
      </dialog>
    </>
  );
}
