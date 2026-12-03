'use client';

import { useState, type ReactNode } from 'react';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { apiSend, errorMessage, useEarlyInput, useServerAction } from '@hl/web-bff/client';

type T = ReturnType<typeof createTranslator>;
interface Candidate {
  userId: string;
  label: string;
}
const CRED_TYPES = ['medical_license', 'specialty_certificate', 'nursing_license', 'physiotherapy_license'] as const;

function useSubmit(t: T) {
  const { pending: busy, run } = useServerAction();
  const [error, setError] = useState<string | null>(null);
  async function submit(path: string, body: unknown, csrfToken: string): Promise<boolean> {
    setError(null);
    const r = await run(() => apiSend('POST', path, body, { csrfToken }));
    if (!r.ok) setError(errorMessage(t, r.code));
    return r.ok;
  }
  const errorBox = error ? (
    <Alert tone="error">{error}</Alert>
  ) : null;
  return { busy, submit, errorBox };
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}
const inputCls = 'rounded-xl border border-black/20 p-2';

export function OnboardForm({ candidates, csrfToken, locale }: { candidates: Candidate[]; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { busy, submit, errorBox } = useSubmit(t);
  const [v, setV] = useState({ userId: candidates[0]?.userId ?? '', nameAr: '', nameEn: '', specAr: '', specEn: '' });
  const formRef = useEarlyInput<HTMLFormElement>();
  if (candidates.length === 0) return <p>{t('admin.onboard.noCandidates')}</p>;
  const text = (k: 'nameAr' | 'nameEn' | 'specAr' | 'specEn', label: MessageKey, dir: 'rtl' | 'ltr') => (
    <Field id={`onb-${k}`} label={t(label)}>
      <input id={`onb-${k}`} dir={dir} required maxLength={120} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={inputCls} />
    </Field>
  );
  return (
    <form
      ref={formRef}
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await submit('/api/v1/admin/providers', { userId: v.userId, displayName: { ar: v.nameAr, en: v.nameEn }, specialty: { ar: v.specAr, en: v.specEn } }, csrfToken);
        if (ok) setV({ ...v, nameAr: '', nameEn: '', specAr: '', specEn: '' });
      }}
    >
      <p className="text-sm">{t('admin.onboard.help')}</p>
      <Field id="onb-member" label={t('admin.onboard.member')}>
        <select id="onb-member" value={v.userId} onChange={(e) => setV({ ...v, userId: e.target.value })} className={inputCls}>
          {candidates.map((c) => (
            <option key={c.userId} value={c.userId}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      {text('nameAr', 'admin.onboard.nameAr', 'rtl')}
      {text('nameEn', 'admin.onboard.nameEn', 'ltr')}
      {text('specAr', 'admin.onboard.specialtyAr', 'rtl')}
      {text('specEn', 'admin.onboard.specialtyEn', 'ltr')}
      {errorBox}
      <div>
        <Button type="submit" disabled={busy}>
          {t('admin.onboard.create')}
        </Button>
      </div>
    </form>
  );
}

export function AddCredentialForm({ providerId, csrfToken, locale }: { providerId: string; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { busy, submit, errorBox } = useSubmit(t);
  const [v, setV] = useState({ type: 'medical_license' as (typeof CRED_TYPES)[number], reference: '', issuingAuthority: '', validFrom: '', validUntil: '' });
  const formRef = useEarlyInput<HTMLFormElement>();
  const id = (k: string) => `cred-${providerId.slice(0, 8)}-${k}`;
  return (
    <details>
      <summary className="cursor-pointer font-medium">{t('admin.onboard.addCredential')}</summary>
      <form
        ref={formRef}
        className="mt-2 grid gap-3 sm:grid-cols-2"
        onSubmit={async (e) => {
          e.preventDefault();
          await submit(`/api/v1/admin/providers/${providerId}/credentials`, { ...v, validUntil: v.validUntil || null }, csrfToken);
        }}
      >
        <Field id={id('type')} label={t('admin.onboard.credType')}>
          <select id={id('type')} value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as typeof v.type })} className={inputCls}>
            {CRED_TYPES.map((c) => (
              <option key={c} value={c}>
                {t(`admin.onboard.credType.${c}` as MessageKey)}
              </option>
            ))}
          </select>
        </Field>
        <Field id={id('ref')} label={t('admin.onboard.reference')}>
          <input id={id('ref')} dir="ltr" required maxLength={80} value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} className={inputCls} />
        </Field>
        <Field id={id('auth')} label={t('admin.onboard.authority')}>
          <input id={id('auth')} dir="auto" required maxLength={160} value={v.issuingAuthority} onChange={(e) => setV({ ...v, issuingAuthority: e.target.value })} className={inputCls} />
        </Field>
        <Field id={id('from')} label={t('admin.onboard.validFrom')}>
          <input id={id('from')} type="date" required value={v.validFrom} onChange={(e) => setV({ ...v, validFrom: e.target.value })} className={inputCls} />
        </Field>
        <Field id={id('until')} label={t('admin.onboard.validUntil')}>
          <input id={id('until')} type="date" value={v.validUntil} onChange={(e) => setV({ ...v, validUntil: e.target.value })} className={inputCls} />
        </Field>
        <div className="sm:col-span-2">
          {errorBox}
          <Button type="submit" variant="secondary" disabled={busy}>
            {t('admin.onboard.addCredential')}
          </Button>
        </div>
      </form>
    </details>
  );
}

export function LinkLoginForm({ providerId, candidates, csrfToken, locale }: { providerId: string; candidates: Candidate[]; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { busy, submit, errorBox } = useSubmit(t);
  const [userId, setUserId] = useState(candidates[0]?.userId ?? '');
  const boxRef = useEarlyInput<HTMLDivElement>();
  if (candidates.length === 0) return <p className="text-sm">{t('admin.onboard.noLogin')}</p>;
  const sel = `link-${providerId.slice(0, 8)}`;
  return (
    <div ref={boxRef} className="flex flex-wrap items-end gap-2">
      <Field id={sel} label={t('admin.onboard.noLogin')}>
        <select id={sel} value={userId} onChange={(e) => setUserId(e.target.value)} className={inputCls}>
          {candidates.map((c) => (
            <option key={c.userId} value={c.userId}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      <Button variant="secondary" disabled={busy} onClick={() => submit(`/api/v1/admin/providers/${providerId}/link`, { userId }, csrfToken)}>
        {t('admin.onboard.link')}
      </Button>
      {errorBox}
    </div>
  );
}
