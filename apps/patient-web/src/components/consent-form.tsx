'use client';

import { useState, type FormEvent } from 'react';
import type { ConsentState } from '@hl/contracts';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button, LiveStatus } from '@hl/ui';
import { apiSend } from '@hl/web-bff/client';

/**
 * Required purposes (privacy, terms, clinical processing) are separate from optional marketing, which is never
 * pre-checked. Every save appends to the ledger; unchecking a previously granted purpose records a withdrawal.
 */
export function ConsentForm({ initial, csrfToken, locale }: { initial: ConsentState; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const [state, setState] = useState(initial);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const decisions = state.purposes
      .map((p) => ({ purpose: p.purpose, decision: fd.get(p.purpose) === 'on' ? ('granted' as const) : ('withdrawn' as const), p }))
      .filter(({ decision, p }) => (decision === 'granted' ? !p.upToDate : p.decision === 'granted'))
      .map(({ purpose, decision }) => ({ purpose, decision }));
    setSaved(false);
    setFailed(false);
    if (decisions.length === 0) {
      setSaved(true);
      return;
    }
    const r = await apiSend<ConsentState>('POST', '/api/v1/consents', { decisions }, { csrfToken });
    if (r.ok && r.data) {
      setState(r.data);
      setSaved(true);
    } else setFailed(true);
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4" aria-labelledby="consent-h">
      <h2 id="consent-h" className="text-xl font-semibold">
        {t('consent.title')}
      </h2>
      {state.bookingAllowed ? <p data-testid="consent-ok">{t('consent.upToDate')}</p> : null}
      <fieldset className="grid gap-3">
        <legend className="sr-only">{t('consent.title')}</legend>
        {state.purposes.map((p) => (
          <div key={p.purpose} className="flex items-start gap-3">
            <input
              id={`c-${p.purpose}`}
              name={p.purpose}
              type="checkbox"
              defaultChecked={p.upToDate}
              className="mt-1 size-5 shrink-0"
              aria-describedby={`c-${p.purpose}-req`}
            />
            <label htmlFor={`c-${p.purpose}`}>
              {t(`consent.${p.purpose}` as MessageKey, { version: p.currentVersion })}{' '}
              <span id={`c-${p.purpose}-req`} className="text-sm font-semibold">
                ({t(p.required ? 'consent.required' : 'consent.optional')})
              </span>
            </label>
          </div>
        ))}
      </fieldset>
      <p className="text-sm">
        <a className="underline" href="/privacy">
          {t('footer.privacy')}
        </a>{' '}
        ·{' '}
        <a className="underline" href="/terms">
          {t('footer.terms')}
        </a>
      </p>
      <LiveStatus>{saved ? <Alert tone="success">{t('consent.saved')}</Alert> : null}</LiveStatus>
      {failed ? <Alert tone="error">{t('error.generic')}</Alert> : null}
      <div>
        <Button type="submit">{t('consent.save')}</Button>
      </div>
    </form>
  );
}
