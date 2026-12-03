'use client';

import { useState } from 'react';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button, LiveStatus } from '@hl/ui';
import { apiSend, errorMessage, useEarlyInput, useServerAction } from '@hl/web-bff/client';

export function ClaimDomainForm({ csrfToken, locale }: { csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [hostname, setHostname] = useState('');
  const [surface, setSurface] = useState<'patient' | 'provider' | 'admin'>('patient');
  const [txt, setTxt] = useState<{ name: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const formRef = useEarlyInput<HTMLFormElement>();
  return (
    <form
      ref={formRef}
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        const r = await run(
          () => apiSend<{ txt: { name: string; value: string } }>('POST', '/api/v1/admin/domains', { hostname, surface }, { csrfToken }),
          (r) => r.ok && !!r.data,
        );
        if (r.ok && r.data) setTxt(r.data.txt);
        else setError(errorMessage(t, r.code));
      }}
    >
      <label htmlFor="domain-host" className="font-medium">
        {t('admin.domains.hostname')}
      </label>
      <input id="domain-host" dir="ltr" required maxLength={253} value={hostname} onChange={(e) => setHostname(e.target.value)} className="rounded-xl border border-black/20 p-2" />
      <label htmlFor="domain-surface" className="font-medium">
        {t('admin.domains.surface')}
      </label>
      <select id="domain-surface" value={surface} onChange={(e) => setSurface(e.target.value as typeof surface)} className="rounded-xl border border-black/20 p-2">
        {(['patient', 'provider', 'admin'] as const).map((s) => (
          <option key={s} value={s}>
            {t(`admin.domains.surface.${s}` as MessageKey)}
          </option>
        ))}
      </select>
      <div>
        <Button type="submit" disabled={pending}>
          {t('admin.domains.claim')}
        </Button>
      </div>
      {error ? (
        <Alert tone="error">{error}</Alert>
      ) : null}
      <LiveStatus>
      {txt ? (
        <div data-testid="domain-txt" className="grid gap-1 rounded-xl border border-black/20 p-3">
          <p>{t('admin.domains.txtHelp')}</p>
          <p>
            {t('admin.domains.txtName')}: <code dir="ltr">{txt.name}</code>
          </p>
          <p className="break-all">
            {t('admin.domains.txtValue')}: <code dir="ltr">{txt.value}</code>
          </p>
        </div>
      ) : null}
      </LiveStatus>
    </form>
  );
}

export function DomainActions({ id, status, isPrimary, csrfToken, locale }: { id: string; status: string; isPrimary: boolean; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [msg, setMsg] = useState<string | null>(null);
  async function act(path: 'verify' | 'revoke') {
    setMsg(null);
    const notYet = (r: { ok: boolean; data?: { verified?: boolean } }) => path === 'verify' && r.ok && r.data?.verified === false;
    const r = await run(
      () => apiSend<{ verified?: boolean }>('POST', `/api/v1/admin/domains/${id}/${path}`, {}, { csrfToken }),
      (r) => r.ok && !notYet(r),
    );
    if (!r.ok) setMsg(errorMessage(t, r.code));
    else if (notYet(r)) setMsg(t('admin.domains.notYet'));
  }
  return (
    <div className="grid gap-1">
      <div className="flex flex-wrap gap-2">
        {status === 'pending' ? (
          <Button variant="secondary" disabled={pending} onClick={() => act('verify')}>
            {t('admin.domains.verify')}
          </Button>
        ) : null}
        {!isPrimary && status !== 'revoked' ? (
          <Button variant="ghost" disabled={pending} onClick={() => act('revoke')}>
            {t('admin.domains.revoke')}
          </Button>
        ) : null}
      </div>
      <LiveStatus>{msg ? <p>{msg}</p> : null}</LiveStatus>
    </div>
  );
}
