'use client';

import { useState } from 'react';
import { PRIVACY_RESOLUTIONS } from '@hl/contracts';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Button } from '@hl/ui';
import { apiSend, useEarlyInput, useServerAction } from '@hl/web-bff/client';

export function PrivacyRequestActions({ id, status, csrfToken, locale }: { id: string; status: string; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [resolution, setResolution] = useState<(typeof PRIVACY_RESOLUTIONS)[number]>('completed_with_retention_exceptions');
  const [msg, setMsg] = useState<string | null>(null);
  const boxRef = useEarlyInput<HTMLDivElement>();
  async function act(path: string, body: unknown) {
    const r = await run(() => apiSend('POST', `/api/v1/admin/privacy-requests/${id}/${path}`, body, { csrfToken }));
    if (!r.ok) setMsg(t('error.generic'));
  }
  const sel = `res-${id.slice(0, 8)}`;
  return (
    <div ref={boxRef} className="flex flex-wrap items-end gap-2">
      {status === 'received' ? (
        <Button variant="secondary" disabled={pending} onClick={() => act('acknowledge', {})}>
          {t('admin.privacy.acknowledge')}
        </Button>
      ) : null}
      <div className="grid gap-1">
        <label htmlFor={sel} className="text-sm font-medium">
          {t('admin.privacy.resolution')}
        </label>
        <select id={sel} value={resolution} onChange={(e) => setResolution(e.target.value as typeof resolution)} className="rounded-xl border border-black/20 p-2">
          {PRIVACY_RESOLUTIONS.map((r) => (
            <option key={r} value={r}>
              {t(`privacy.resolution.${r}` as MessageKey)}
            </option>
          ))}
        </select>
      </div>
      <Button disabled={pending} onClick={() => act('close', { resolution })}>
        {t('admin.privacy.close')}
      </Button>
      {msg ? <p role="alert">{msg}</p> : null}
    </div>
  );
}
