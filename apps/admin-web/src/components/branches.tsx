'use client';

import { useState } from 'react';
import type { Branch } from '@hl/contracts';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button, LiveStatus } from '@hl/ui';
import { apiSend, errorMessage, useEarlyInput, useServerAction } from '@hl/web-bff/client';
const inputCls = 'min-h-11 rounded-xl border border-black/20 p-2';

/** D-22: add a branch. Codes are unique per tenant and cannot change later. */
export function CreateBranchForm({ csrfToken, locale }: { csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [v, setV] = useState({ code: '', nameAr: '', nameEn: '' });
  const [error, setError] = useState<string | null>(null);
  const formRef = useEarlyInput<HTMLFormElement>();
  const field = (k: keyof typeof v, label: MessageKey, dir: 'ltr' | 'rtl' | 'auto', extra?: { pattern?: string; describedBy?: string }) => (
    <div className="grid gap-1">
      <label htmlFor={`branch-${k}`} className="font-medium">
        {t(label)}
      </label>
      <input
        id={`branch-${k}`}
        dir={dir}
        required
        maxLength={k === 'code' ? 40 : 120}
        pattern={extra?.pattern}
        aria-describedby={extra?.describedBy}
        value={v[k]}
        onChange={(e) => setV((cur) => ({ ...cur, [k]: e.target.value }))}
        className={inputCls}
      />
    </div>
  );
  return (
    <form
      ref={formRef}
      className="grid gap-3 sm:grid-cols-3 sm:items-end"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        const r = await run(() => apiSend<Branch>('POST', '/api/v1/admin/branches', { code: v.code, name: { ar: v.nameAr, en: v.nameEn } }, { csrfToken }));
        if (r.ok) setV({ code: '', nameAr: '', nameEn: '' });
        else setError(errorMessage(t, r.code));
      }}
    >
      {field('code', 'admin.branches.code', 'ltr', { pattern: '[a-z0-9-]{2,40}', describedBy: 'branch-code-help' })}
      {field('nameAr', 'admin.branches.nameAr', 'rtl')}
      {field('nameEn', 'admin.branches.nameEn', 'ltr')}
      <p id="branch-code-help" className="text-sm sm:col-span-3">
        {t('admin.branches.codeHelp')}
      </p>
      <div>
        <Button type="submit" disabled={pending}>
          {t('admin.branches.add')}
        </Button>
      </div>
      {error ? (
        <div className="sm:col-span-3">
          <Alert tone="error">{error}</Alert>
        </div>
      ) : null}
    </form>
  );
}

/** Deactivate or reactivate one non-default branch (versioned; a concurrent edit is reported, never overwritten). */
export function BranchStatusAction({ branch, csrfToken, locale }: { branch: Branch; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [msg, setMsg] = useState<string | null>(null);
  const next = branch.status === 'active' ? 'inactive' : 'active';
  return (
    <div className="grid gap-1">
      <Button
        variant="secondary"
        disabled={pending}
        onClick={async () => {
          setMsg(null);
          const r = await run(() => apiSend('PUT', `/api/v1/admin/branches/${branch.id}`, { version: branch.version, status: next }, { csrfToken }));
          if (!r.ok) setMsg(errorMessage(t, r.code));
        }}
      >
        {t(next === 'inactive' ? 'admin.branches.deactivate' : 'admin.branches.reactivate')}
        <span className="sr-only"> — {branch.name[locale]}</span>
      </Button>
      <LiveStatus>{msg ? <p>{msg}</p> : null}</LiveStatus>
    </div>
  );
}
