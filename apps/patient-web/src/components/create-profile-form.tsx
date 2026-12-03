'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createTranslator, type Locale } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';

// Copy comes from the @hl/i18n catalogue (ADR-0020 §3), like every other client component; DRAFT translations (R-12).
export function CreateProfileForm({ csrfToken, locale }: { csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const c = {
    given: t('profile.givenName'),
    family: t('profile.familyName'),
    lang: t('profile.language'),
    submit: t('profile.save'),
    required: t('profile.fieldRequired'),
    summary: t('profile.errorSummary'),
    failed: t('profile.createFailed'),
  };
  const [errors, setErrors] = useState<{ field: 'givenName' | 'familyName'; label: string }[]>([]);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  // Focus the error summary after it is committed to the DOM.
  useEffect(() => {
    if (attempt > 0 && errors.length) summaryRef.current?.focus();
  }, [attempt, errors.length]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = {
      givenName: String(fd.get('givenName') ?? '').trim(),
      familyName: String(fd.get('familyName') ?? '').trim(),
      preferredLocale: String(fd.get('preferredLocale') ?? locale),
    };
    const errs: typeof errors = [];
    if (!body.givenName) errs.push({ field: 'givenName', label: c.given });
    if (!body.familyName) errs.push({ field: 'familyName', label: c.family });
    setErrors(errs);
    setFailed(false);
    if (errs.length) {
      setAttempt((n) => n + 1);
      return;
    }
    setBusy(true);
    const r = await fetch('/api/v1/patients/me', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    setBusy(false);
    if (r.ok || r.status === 409) window.location.reload();
    else setFailed(true);
  }

  const invalid = (f: string) => errors.some((e) => e.field === f);
  return (
    <form noValidate onSubmit={onSubmit} className="grid max-w-md gap-4">
      {errors.length > 0 && (
        <div ref={summaryRef} tabIndex={-1}>
          <Alert tone="error" title={c.summary}>
            <ul className="list-disc ps-5">
              {errors.map((e) => (
                <li key={e.field}>
                  <a href={`#${e.field}`} className="underline">
                    {e.label}: {c.required}
                  </a>
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {failed && <Alert tone="error">{c.failed}</Alert>}
      {(['givenName', 'familyName'] as const).map((f) => (
        <div key={f} className="grid gap-1">
          <label htmlFor={f} className="font-medium">
            {f === 'givenName' ? c.given : c.family}
          </label>
          <input
            id={f}
            name={f}
            autoComplete={f === 'givenName' ? 'given-name' : 'family-name'}
            maxLength={100}
            aria-invalid={invalid(f) || undefined}
            aria-describedby={invalid(f) ? `${f}-err` : undefined}
            className="min-h-11 rounded-lg border-2 border-black/30 px-3"
          />
          {invalid(f) && (
            <p id={`${f}-err`} className="text-sm text-red-800">
              {c.required}
            </p>
          )}
        </div>
      ))}
      <div className="grid gap-1">
        <label htmlFor="preferredLocale" className="font-medium">
          {c.lang}
        </label>
        <select id="preferredLocale" name="preferredLocale" defaultValue={locale} className="min-h-11 rounded-lg border-2 border-black/30 px-3">
          <option value="ar" lang="ar">
            العربية
          </option>
          <option value="en" lang="en">
            English
          </option>
        </select>
      </div>
      <div>
        <Button type="submit" disabled={busy}>
          {c.submit}
        </Button>
      </div>
    </form>
  );
}
