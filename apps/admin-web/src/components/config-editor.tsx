'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import type { ConfigVersion } from '@hl/contracts';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button, Card } from '@hl/ui';
import { apiSend, errorMessage, useEarlyInput, useServerAction } from '@hl/web-bff/client';

const COLORS = ['primary', 'primaryStrong', 'onPrimary', 'surface', 'text'] as const;
const FEATURES = ['clinicVisits', 'telemedicine', 'homeServices', 'payments', 'notifications'] as const;
const FONTS = ['system', 'humanist', 'serif'] as const;
type Branding = ConfigVersion['branding'];
type Features = ConfigVersion['features'];

/** W-6: a contrast pair id such as "onPrimary/primary" named with the colour labels ("Text on primary on Primary colour"). */
function pairLabel(t: ReturnType<typeof createTranslator>, pair: string): string {
  const [fg, bg] = pair.split('/');
  return t('admin.config.pair', { fg: t(`admin.config.color.${fg}` as MessageKey), bg: t(`admin.config.color.${bg}` as MessageKey) });
}

function useMessage(t: ReturnType<typeof createTranslator>) {
  const [error, setError] = useState<string | null>(null);
  const show = (code?: string) => setError(errorMessage(t, code));
  return { error, setError, show };
}

/**
 * Edits the tenant's single open draft. Colours are hex only (no CSS text); the preview applies them to a sample card and the
 * server's contrast report decides whether publishing is allowed. Publish needs an explicit confirmation.
 */
export function ConfigEditor({ draft, publishedVersion, csrfToken, locale }: { draft: ConfigVersion | null; publishedVersion: number; csrfToken: string; locale: Locale }) {
  const t = createTranslator(locale);
  const { pending: busy, run } = useServerAction();
  const [b, setB] = useState<Branding | null>(draft?.branding ?? null);
  const [f, setF] = useState<Features>(draft?.features ?? {});
  const [contrast, setContrast] = useState(draft?.contrast ?? []);
  const [revision, setRevision] = useState(draft?.revision ?? 1);
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { error, setError, show } = useMessage(t);
  const formRef = useEarlyInput<HTMLFormElement>();

  useEffect(() => {
    if (confirm) document.getElementById('config-confirm')?.focus();
  }, [confirm]);

  if (!draft || !b) {
    return (
      <div>
        <Button
          disabled={busy}
          onClick={async () => {
            const r = await run(() => apiSend('POST', '/api/v1/admin/config/drafts', {}, { csrfToken }));
            if (!r.ok) show(r.code);
          }}
        >
          {t('admin.config.newDraft')}
        </Button>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    );
  }

  const set = (patch: Partial<Branding>) => {
    setSaved(false);
    setB({ ...b, ...patch });
  };
  async function save(): Promise<boolean> {
    setError(null);
    // Saving a draft keeps the editor's own state (revision, contrast); it does not refresh the page.
    const r = await run(() => apiSend<ConfigVersion>('PUT', `/api/v1/admin/config/drafts/${draft!.id}`, { revision, branding: b, features: f }, { csrfToken }), () => false);
    if (!r.ok || !r.data) {
      show(r.code);
      return false;
    }
    setRevision(r.data.revision);
    setContrast(r.data.contrast);
    setSaved(true);
    return r.data.contrast.length === 0;
  }
  async function publish() {
    if (!(await save())) return setConfirm(false);
    const r = await run(() => apiSend('POST', `/api/v1/admin/config/drafts/${draft!.id}/publish`, { expectedPublishedVersion: publishedVersion }, { csrfToken }));
    setConfirm(false);
    if (!r.ok) show(r.code);
  }

  const text = (id: string, label: MessageKey, value: string, onChange: (v: string) => void, dir: 'rtl' | 'ltr' | 'auto' = 'auto', type = 'text') => (
    <div className="grid gap-1">
      <label htmlFor={id} className="font-medium">
        {t(label)}
      </label>
      <input id={id} type={type} dir={dir} value={value} maxLength={120} onChange={(e) => onChange(e.target.value)} className="rounded-xl border border-black/20 p-2" />
    </div>
  );
  const previewStyle = { background: b.colors.surface, color: b.colors.text } as CSSProperties;

  return (
    <Card title={t('admin.config.draft', { version: draft.version })}>
      <div className="grid gap-5 lg:grid-cols-2">
        <form ref={formRef} className="grid gap-3" onSubmit={(e) => e.preventDefault()}>
          {text('name-ar', 'admin.config.nameAr', b.displayName.ar, (v) => set({ displayName: { ...b.displayName, ar: v } }), 'rtl')}
          {text('name-en', 'admin.config.nameEn', b.displayName.en, (v) => set({ displayName: { ...b.displayName, en: v } }), 'ltr')}
          {text('tagline-ar', 'admin.config.taglineAr', b.tagline.ar, (v) => set({ tagline: { ...b.tagline, ar: v } }), 'rtl')}
          {text('tagline-en', 'admin.config.taglineEn', b.tagline.en, (v) => set({ tagline: { ...b.tagline, en: v } }), 'ltr')}
          {text('emergency-ar', 'admin.config.emergencyAr', b.emergencyNotice.ar, (v) => set({ emergencyNotice: { ...b.emergencyNotice, ar: v } }), 'rtl')}
          {text('emergency-en', 'admin.config.emergencyEn', b.emergencyNotice.en, (v) => set({ emergencyNotice: { ...b.emergencyNotice, en: v } }), 'ltr')}
          <fieldset className="grid gap-2 sm:grid-cols-2">
            {COLORS.map((c) => (
              <div key={c} className="flex items-center gap-2">
                <input
                  id={`color-${c}`}
                  type="color"
                  value={b.colors[c].toLowerCase()}
                  onChange={(e) => set({ colors: { ...b.colors, [c]: e.target.value.toUpperCase() } })}
                  className="h-11 w-14 rounded border border-black/20"
                />
                <label htmlFor={`color-${c}`}>{t(`admin.config.color.${c}` as MessageKey)}</label>
                <span className="text-sm" dir="ltr">
                  {b.colors[c]}
                </span>
              </div>
            ))}
          </fieldset>
          <div className="grid gap-1">
            <label htmlFor="font" className="font-medium">
              {t('admin.config.font')}
            </label>
            <select id="font" value={b.font} onChange={(e) => set({ font: e.target.value as Branding['font'] })} className="rounded-xl border border-black/20 p-2">
              {FONTS.map((x) => (
                <option key={x} value={x}>
                  {t(`admin.config.fontName.${x}` as MessageKey)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <label htmlFor="locale" className="font-medium">
              {t('admin.config.defaultLocale')}
            </label>
            <select id="locale" value={b.defaultLocale} onChange={(e) => set({ defaultLocale: e.target.value as 'ar' | 'en' })} className="rounded-xl border border-black/20 p-2">
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
          </div>
          {text('support-phone', 'admin.config.supportPhone', b.supportContact.phone ?? '', (v) => set({ supportContact: { ...b.supportContact, phone: v || null } }), 'ltr', 'tel')}
          {text('support-email', 'admin.config.supportEmail', b.supportContact.email ?? '', (v) => set({ supportContact: { ...b.supportContact, email: v || null } }), 'ltr', 'email')}
          <fieldset className="grid gap-2">
            <legend className="font-medium">{t('admin.config.features')}</legend>
            <p className="text-sm">{t('admin.config.featuresHelp')}</p>
            {FEATURES.map((x) => (
              <label key={x} className="flex items-center gap-2">
                <input type="checkbox" checked={f[x] === true} onChange={(e) => (setSaved(false), setF({ ...f, [x]: e.target.checked }))} className="h-5 w-5" />
                {t(`admin.config.feature.${x}` as MessageKey)}
              </label>
            ))}
          </fieldset>
        </form>
        <section aria-labelledby="preview-h" className="grid content-start gap-3">
          <h3 id="preview-h" className="font-semibold">
            {t('admin.config.preview')}
          </h3>
          <div data-testid="config-preview" className="rounded-2xl border border-black/10 p-4" style={previewStyle}>
            <div className="rounded-xl p-3 font-bold" style={{ background: b.colors.primary, color: b.colors.onPrimary }}>
              {b.displayName[locale]}
            </div>
            <p className="mt-3">{b.tagline[locale]}</p>
            <p className="mt-2 font-semibold" style={{ color: b.colors.primaryStrong }}>
              {b.emergencyNotice[locale]}
            </p>
          </div>
          <div role="status" data-testid="config-contrast">
            {contrast.length === 0 ? (
              <p>{t('admin.config.contrastOk')}</p>
            ) : (
              <ul className="grid gap-1">
                {contrast.map((c) => (
                  <li key={c.pair}>
                    <Alert tone="warning">{t('admin.config.contrastIssue', { pair: pairLabel(t, c.pair), ratio: c.ratio })}</Alert>
                  </li>
                ))}
              </ul>
            )}
            {saved ? <p>{t('admin.config.saved')}</p> : null}
          </div>
          {error ? (
            <Alert tone="error">{error}</Alert>
          ) : null}
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" disabled={busy} onClick={save}>
              {t('admin.config.save')}
            </Button>
            <Button disabled={busy} onClick={() => setConfirm(true)}>
              {t('admin.config.publish')}
            </Button>
          </div>
          {confirm ? (
            <div role="group" aria-label={t('admin.config.confirmPublish')} className="grid gap-3 rounded-xl border border-amber-700/40 bg-amber-50 p-3">
              <p>{t('admin.config.publishConfirm')}</p>
              <div className="flex flex-wrap gap-3">
                <Button id="config-confirm" disabled={busy} onClick={publish}>
                  {t('admin.config.confirmPublish')}
                </Button>
                <Button variant="ghost" onClick={() => setConfirm(false)}>
                  {t('admin.config.cancel')}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </Card>
  );
}

export function RollbackButton({ id, publishedVersion, csrfToken, locale, label }: { id: string; publishedVersion: number; csrfToken: string; locale: Locale; label: string }) {
  const t = createTranslator(locale);
  const { pending: busy, run } = useServerAction();
  const { error, show } = useMessage(t);
  return (
    <div className="grid gap-1">
      <Button
        variant="secondary"
        disabled={busy}
        onClick={async () => {
          const r = await run(() => apiSend('POST', `/api/v1/admin/config/versions/${id}/rollback`, { expectedPublishedVersion: publishedVersion }, { csrfToken }));
          if (!r.ok) show(r.code);
        }}
      >
        {label}
      </Button>
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}
