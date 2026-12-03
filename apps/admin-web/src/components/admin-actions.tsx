'use client';

import { useState, type FormEvent } from 'react';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button, ConfirmPanel, LiveStatus } from '@hl/ui';
import { apiSend, errorMessage, useServerAction, type ApiOutcome } from '@hl/web-bff/client';

/**
 * W-15 (ADR-0019): writes run through useServerAction — busy while in flight and refreshed in place instead of a full reload, so a
 * second press cannot resend the old version. Success is announced in an always-present status region (W-5); an error Alert already
 * carries role=alert, so it is not wrapped in another live region (QA-15).
 */
function useResult(locale: Locale) {
  const t = createTranslator(locale);
  const { pending, run } = useServerAction();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function send(fn: () => Promise<ApiOutcome<unknown>>): Promise<ApiOutcome<unknown>> {
    setMsg(null);
    const r = await run(fn);
    setMsg(r.ok ? { ok: true, text: t('admin.saved') } : { ok: false, text: errorMessage(t, r.code) });
    return r;
  }
  const node = (
    <>
      <LiveStatus className="w-full">{msg?.ok ? <Alert tone="success">{msg.text}</Alert> : null}</LiveStatus>
      {msg && !msg.ok ? (
        <div className="w-full">
          <Alert tone="error">{msg.text}</Alert>
        </div>
      ) : null}
    </>
  );
  return { t, pending, send, node };
}

export function ServiceToggle({ id, version, active, csrfToken, locale }: { id: string; version: number; active: boolean; csrfToken: string; locale: Locale }) {
  const { t, pending, send, node } = useResult(locale);
  return (
    <>
      <Button variant="secondary" disabled={pending} onClick={() => send(() => apiSend('PATCH', `/api/v1/admin/services/${id}`, { version, status: active ? 'inactive' : 'active' }, { csrfToken }))}>
        {t(active ? 'admin.services.deactivate' : 'admin.services.activate')}
      </Button>
      {node}
    </>
  );
}

export function CreateServiceForm({ providers, csrfToken, locale }: { providers: { id: string; name: string }[]; csrfToken: string; locale: Locale }) {
  const { t, pending, send, node } = useResult(locale);
  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const s = (k: string) => String(f.get(k) ?? '').trim();
    const r = await send(() =>
      apiSend(
        'POST',
        '/api/v1/admin/services',
        {
          code: s('code'),
          name: { ar: s('nameAr'), en: s('nameEn') },
          description: { ar: '', en: '' },
          preparation: { ar: '', en: '' },
          location: { ar: s('locationAr'), en: s('locationEn') },
          category: s('category'),
          modality: 'clinic',
          durationMinutes: Number(s('duration')),
          priceMinor: Number(s('price')),
          taxRateBp: 0,
          cancellationHours: Number(s('cancellation')),
          providerIds: f.getAll('providerIds').map(String),
        },
        { csrfToken },
      ),
    );
    if (r.ok) form.reset(); // as the full reload did
  }
  const field = (name: string, label: MessageKey | string, props: Record<string, unknown> = {}) => (
    <div className="grid gap-1">
      <label htmlFor={`f-${name}`} className="font-medium">
        {label.includes('.') ? t(label as MessageKey) : label}
      </label>
      <input id={`f-${name}`} name={name} required className="min-h-11 rounded-lg border-2 border-black/30 px-3" {...props} />
    </div>
  );
  return (
    <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" aria-labelledby="create-h">
      <h2 id="create-h" className="text-xl font-semibold sm:col-span-2">
        {t('admin.services.create')}
      </h2>
      {field('code', 'admin.services.code', { pattern: '[a-z0-9-]{2,40}', dir: 'ltr' })}
      {field('category', 'admin.services.category', { pattern: '[a-z0-9-]{2,40}', defaultValue: 'general-practice', dir: 'ltr' })}
      {field('nameAr', 'admin.services.nameAr', { lang: 'ar', dir: 'rtl' })}
      {field('nameEn', 'admin.services.nameEn', { lang: 'en', dir: 'ltr' })}
      {field('locationAr', `${t('services.location')} (AR)`, { lang: 'ar', dir: 'rtl', required: false })}
      {field('locationEn', `${t('services.location')} (EN)`, { lang: 'en', dir: 'ltr', required: false })}
      {field('duration', 'admin.services.duration', { type: 'number', min: 5, max: 480, defaultValue: 30 })}
      {field('price', 'admin.services.priceMinor', { type: 'number', min: 0, defaultValue: 0 })}
      {field('cancellation', 'admin.services.cancellation', { type: 'number', min: 0, max: 720, defaultValue: 24 })}
      <fieldset className="grid gap-2 sm:col-span-2">
        <legend className="font-medium">{t('admin.services.providers')}</legend>
        {providers.map((p) => (
          <label key={p.id} className="flex items-center gap-2">
            <input type="checkbox" name="providerIds" value={p.id} className="size-5" /> {p.name}
          </label>
        ))}
      </fieldset>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={pending}>
          {t('admin.services.create')}
        </Button>
      </div>
      <div className="sm:col-span-2">{node}</div>
    </form>
  );
}

/**
 * W-4 (ADR-0019 §5): verifying or rejecting a credential asks first and names it (type, reference, validity) — a verified medical
 * licence is what lets its holder accept a release (D-40).
 */
export function CredentialDecision(p: {
  providerId: string;
  credentialId: string;
  type: string;
  reference: string;
  validUntil: string | null;
  csrfToken: string;
  locale: Locale;
}) {
  const { t, pending, send, node } = useResult(p.locale);
  const [asking, setAsking] = useState<'verified' | 'rejected' | null>(null);
  const typeKey = `admin.onboard.credType.${p.type}` as MessageKey;
  const type = t(typeKey) !== typeKey ? t(typeKey) : p.type;
  const until = p.validUntil
    ? new Intl.DateTimeFormat(p.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${p.validUntil}T00:00:00Z`))
    : t('admin.providers.noEndDate');
  const decide = async (decision: 'verified' | 'rejected') => {
    const r = await send(() => apiSend('POST', `/api/v1/admin/providers/${p.providerId}/credentials/${p.credentialId}/verify`, { decision }, { csrfToken: p.csrfToken }));
    if (!r.ok) setAsking(null);
  };
  return (
    <>
      <Button disabled={pending || asking !== null} onClick={() => setAsking('verified')}>
        {t('admin.providers.verify')}
      </Button>
      <Button variant="secondary" disabled={pending || asking !== null} onClick={() => setAsking('rejected')}>
        {t('admin.providers.reject')}
      </Button>
      {asking ? (
        <ConfirmPanel
          label={t(asking === 'verified' ? 'admin.providers.verify' : 'admin.providers.reject')}
          text={
            <p>
              {t(asking === 'verified' ? 'admin.providers.verifyConfirm' : 'admin.providers.rejectConfirm', { type, until })}{' '}
              <span dir="ltr">{p.reference}</span>
            </p>
          }
          confirmLabel={t(asking === 'verified' ? 'admin.providers.verifyYes' : 'admin.providers.rejectYes')}
          cancelLabel={t('admin.providers.decisionCancel')}
          busy={pending}
          onConfirm={() => decide(asking)}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      {node}
    </>
  );
}

export function RoleToggle({ userId, role, active, csrfToken, locale }: { userId: string; role: string; active: boolean; csrfToken: string; locale: Locale }) {
  const { t, pending, send, node } = useResult(locale);
  return (
    <>
      <Button variant="secondary" disabled={pending} onClick={() => send(() => apiSend('POST', `/api/v1/admin/members/${userId}/roles`, { role, active: !active }, { csrfToken }))}>
        {t(active ? 'admin.roles.revoke' : 'admin.roles.grant', { role: t(`role.${role}` as MessageKey) })}
      </Button>
      {node}
    </>
  );
}
