'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { apiSend } from '@hl/web-bff/client';

interface Profile {
  givenName: string;
  familyName: string;
  preferredLocale: 'ar' | 'en';
  version: number;
}

/**
 * GAP-02 (legacy LEG-PROF-002, redesigned): edit own names and preferred language; identity comes from the session.
 * Focus moves into the form when it opens and back to "Edit profile" when it closes; a stale save reloads the latest version.
 */
export function EditProfile({ profile, csrfToken, locale }: { profile: Profile; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(profile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // QA-11: after a conflict, saving again is offered only once the refreshed (newer) version has arrived.
  const [refreshing, startRefresh] = useTransition();
  const editRef = useRef<HTMLButtonElement>(null);
  const firstRef = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (open) firstRef.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      editRef.current?.focus();
    }
  }, [open]);
  // After a refresh the server's newer version arrives as a prop: keep the user's edits, take the new version.
  useEffect(() => {
    setV((cur) => ({ ...cur, version: profile.version }));
  }, [profile.version]);

  const close = () => {
    restoreFocus.current = true;
    setError(null);
    setOpen(false);
  };

  if (!open)
    return (
      <div>
        {/* Unavailable but still focusable while the saved version loads (focus returns here after saving). */}
        <Button ref={editRef} variant="secondary" aria-disabled={refreshing || undefined} onClick={() => !refreshing && (setV(profile), setOpen(true))}>
          {t('profile.edit')}
        </Button>
      </div>
    );
  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const r = await apiSend('PATCH', '/api/v1/patients/me', { givenName: v.givenName, familyName: v.familyName, preferredLocale: v.preferredLocale, version: v.version }, { csrfToken });
        setBusy(false);
        if (r.ok) {
          close();
          // QA-18: until the saved version arrives, reopening would start from the old one.
          startRefresh(() => router.refresh());
        } else if (r.code === 'STALE_VERSION') {
          setError(t('profile.error.STALE_VERSION'));
          startRefresh(() => router.refresh());
        } else {
          const k = `error.${r.code}` as MessageKey;
          setError(r.code && t(k) !== k ? t(k) : t('error.generic'));
        }
      }}
    >
      <label htmlFor="pf-given" className="font-medium">
        {t('profile.givenName')}
      </label>
      <input ref={firstRef} id="pf-given" required maxLength={100} dir="auto" value={v.givenName} onChange={(e) => setV({ ...v, givenName: e.target.value })} className="rounded-xl border border-black/20 p-2" />
      <label htmlFor="pf-family" className="font-medium">
        {t('profile.familyName')}
      </label>
      <input id="pf-family" required maxLength={100} dir="auto" value={v.familyName} onChange={(e) => setV({ ...v, familyName: e.target.value })} className="rounded-xl border border-black/20 p-2" />
      <label htmlFor="pf-lang" className="font-medium">
        {t('profile.language')}
      </label>
      <select id="pf-lang" value={v.preferredLocale} onChange={(e) => setV({ ...v, preferredLocale: e.target.value as 'ar' | 'en' })} className="rounded-xl border border-black/20 p-2">
        <option value="ar">العربية</option>
        <option value="en">English</option>
      </select>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy || refreshing}>
          {t('profile.save')}
        </Button>
        <Button variant="ghost" type="button" onClick={close}>
          {t('profile.cancel')}
        </Button>
      </div>
    </form>
  );
}
