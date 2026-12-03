'use client';

import { useState } from 'react';
import type { NotificationPreferences } from '@hl/contracts';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { apiSend, useEarlyInput } from '@hl/web-bff/client';

/** F09: own channel choices. Native checkboxes; result announced in a status region. */
export function NotificationPreferencesForm({ initial, csrfToken, locale }: { initial: NotificationPreferences; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const formRef = useEarlyInput<HTMLFormElement>();
  const box = (k: 'email' | 'sms' | 'reminders', label: MessageKey) => (
    <label className="flex min-h-11 items-center gap-3">
      <input type="checkbox" className="h-5 w-5" checked={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} />
      {t(label)}
    </label>
  );
  return (
    <form
      ref={formRef}
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await apiSend<NotificationPreferences>('PUT', '/api/v1/notifications/preferences', { version: v.version, email: v.email, sms: v.sms, reminders: v.reminders }, { csrfToken });
        setBusy(false);
        if (r.ok && r.data) {
          setV(r.data);
          setMsg({ ok: true, text: t('prefs.saved') });
        } else {
          const k = `error.${r.code}` as MessageKey;
          setMsg({ ok: false, text: r.code && t(k) !== k ? t(k) : t('error.generic') });
        }
      }}
    >
      <p>{t('prefs.inApp')}</p>
      {box('email', 'prefs.email')}
      {box('sms', 'prefs.sms')}
      {box('reminders', 'prefs.reminders')}
      {!v.externalChannelsAvailable ? <p className="text-sm">{t('prefs.notYet')}</p> : null}
      {/* QA-15/W-5: success is announced politely; an error Alert carries role=alert itself. */}
      <div role="status" data-testid="prefs-status">
        {msg?.ok ? <Alert tone="success">{msg.text}</Alert> : null}
      </div>
      {msg && !msg.ok ? <Alert tone="error">{msg.text}</Alert> : null}
      <div>
        <Button type="submit" disabled={busy}>
          {t('prefs.save')}
        </Button>
      </div>
    </form>
  );
}
