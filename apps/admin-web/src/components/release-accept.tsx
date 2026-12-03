'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createTranslator, formatDateTime, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { apiSend, useEarlyInput } from '@hl/web-bff/client';

interface Fmt {
  locale: Locale;
  country: string;
  timeZone: string;
}

/** The recorded acceptance (also shown straight after accepting, before the page refresh arrives). */
export function AcceptedNote({ acceptedAt, locale, country, timeZone }: { acceptedAt: string } & Fmt) {
  const t = createTranslator(locale, country);
  return (
    <p data-testid="release-accepted" className="font-semibold">
      {t('release.accepted', { date: formatDateTime(acceptedAt, locale, country, timeZone) })}
    </p>
  );
}

/**
 * D-24: explicit confirmation of the versioned statement, then one accept call. The release id and statement version come from
 * the server's view of the release under review; the API refuses anything else (RELEASE_MISMATCH).
 */
export function AcceptRelease({ releaseId, statementVersion, csrfToken, locale, country, timeZone }: { releaseId: string; statementVersion: string; csrfToken: string } & Fmt) {
  const t = createTranslator(locale, country);
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptedAt, setAcceptedAt] = useState<string | null>(null);
  // W-2: after a refusal the page reloads the release under review; nothing can be accepted until it has arrived.
  const [refreshing, startRefresh] = useTransition();
  const formRef = useEarlyInput<HTMLFormElement>();
  if (acceptedAt) return <AcceptedNote acceptedAt={acceptedAt} locale={locale} country={country} timeZone={timeZone} />;
  return (
    <form
      ref={formRef}
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await apiSend<{ acceptedAt: string }>('POST', '/api/v1/admin/release/accept', { releaseId, statementVersion }, { csrfToken });
        setBusy(false);
        if (r.ok && r.data) {
          setAcceptedAt(r.data.acceptedAt);
          startRefresh(() => router.refresh());
        } else {
          // W-2: a confirmation applies to the release and statement that were on screen; any refusal clears it.
          setConfirmed(false);
          const k = `error.${r.code}` as MessageKey;
          setError(r.code && t(k) !== k ? t(k) : t('error.generic'));
          if (r.code === 'STEP_UP_REQUIRED' || r.code === 'RELEASE_MISMATCH' || r.code === 'CONFLICT') startRefresh(() => router.refresh());
        }
      }}
    >
      <div className="flex items-start gap-3">
        <input id="release-statement" type="checkbox" className="mt-1 size-5 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
        <label htmlFor="release-statement">{t('release.statement')}</label>
      </div>
      <div>
        <Button type="submit" disabled={!confirmed || busy || refreshing}>
          {t('release.accept')}
        </Button>
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </form>
  );
}
