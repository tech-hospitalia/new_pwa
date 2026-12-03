'use client';

import { useRef, useState } from 'react';
import type { PatientSearchResult } from '@hl/contracts';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { apiSend } from './client.js';
import { useEarlyInput } from './early-input.js';

const MAX_RESULTS = 20;

/**
 * D-23/D-34: find a patient by name, for clinicians (their own patients) and tenant admins (whole tenant).
 * The name is sent in a POST body and kept only in component state: never in the address bar, history or any URL (D-35).
 * Results are names only; there is no link to a record because neither surface has a patient record screen yet.
 */
export function PatientSearch({
  endpoint,
  csrfToken,
  locale,
  country,
}: {
  endpoint: '/api/v1/admin/patients/search' | '/api/v1/provider/patients/search';
  csrfToken: string;
  locale: Locale;
  country: string;
}) {
  const t = createTranslator(locale, country);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<PatientSearchResult[] | null>(null);
  const formRef = useEarlyInput<HTMLFormElement>();
  const inputRef = useRef<HTMLInputElement>(null);
  const tooShort = error === t('patients.search.tooShort');

  return (
    <div className="grid gap-4">
      <form
        ref={formRef}
        noValidate
        role="search"
        className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
        onSubmit={async (e) => {
          e.preventDefault();
          const query = q.trim();
          setItems(null);
          if (query.length < 2) {
            setError(t('patients.search.tooShort'));
            inputRef.current?.focus();
            return;
          }
          setBusy(true);
          setError(null);
          const r = await apiSend<{ items: PatientSearchResult[] }>('POST', endpoint, { q: query }, { csrfToken });
          setBusy(false);
          if (r.ok && r.data) setItems(r.data.items);
          else {
            const k = `error.${r.code}` as MessageKey;
            setError(r.code && t(k) !== k ? t(k) : t('error.generic'));
          }
        }}
      >
        <div className="grid gap-1">
          <label htmlFor="patient-search-q" className="font-medium">
            {t('patients.search.label')}
          </label>
          <input
            ref={inputRef}
            id="patient-search-q"
            type="search"
            dir="auto"
            maxLength={60}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="patient-search-hint"
            aria-invalid={tooShort || undefined}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="min-h-11 min-w-0 rounded-xl border border-black/20 p-2"
          />
          <p id="patient-search-hint" className="text-sm">
            {t('patients.search.hint')}
          </p>
        </div>
        <div className="sm:pb-7">
          <Button type="submit" disabled={busy}>
            {t('patients.search.submit')}
          </Button>
        </div>
      </form>
      {/* Alert carries role="alert" for errors itself; no extra wrapper, so the error is announced once. */}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <p role="status" className="font-medium">
        {items === null ? '' : items.length === 0 ? t('patients.search.none') : t('patients.search.found', { count: items.length })}
      </p>
      {items && items.length > 0 ? (
        <ul className="grid gap-2" aria-label={t('patients.search.results')}>
          {items.map((p) => (
            <li key={p.id} data-testid="patient-result" className="rounded-2xl border border-black/10 bg-white p-4 font-semibold">
              <bdi>{p.givenName}</bdi> <bdi>{p.familyName}</bdi>
            </li>
          ))}
        </ul>
      ) : null}
      {items && items.length >= MAX_RESULTS ? <p className="text-sm">{t('patients.search.more')}</p> : null}
    </div>
  );
}
