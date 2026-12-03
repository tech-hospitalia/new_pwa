'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { Addendum, Encounter } from '@hl/contracts';
import { createTranslator, dateTime, type Locale, type MessageKey, type TenantFmt } from '@hl/i18n';
import { Alert, Button, Card, LiveStatus, StatusBadge } from '@hl/ui';
import { apiSend, useEarlyInput } from '@hl/web-bff/client';

type Confirm = 'sign' | 'release' | 'void' | null;

interface Props {
  appointmentId: string;
  view: { encounter: Encounter | null; addenda: Addendum[]; voided: Encounter[] };
  writable: boolean;
  csrfToken: string;
  locale: Locale;
  fmt: TenantFmt;
}

/**
 * Clinician note editor (ADR-0011). Every action sends the version it was rendered with, so a second tab gets STALE_VERSION
 * instead of overwriting. Signing, sharing and voiding need an explicit second confirmation. Text never goes into the URL.
 */
export function EncounterEditor({ appointmentId, view, writable, csrfToken, locale, fmt }: Props) {
  const t = createTranslator(locale);
  const router = useRouter();
  const e = view.encounter;
  const [note, setNote] = useState(e?.status === 'draft' ? e.note : '');
  const [addendum, setAddendum] = useState('');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // W-1: after a write the page refreshes to the new version; until it arrives every action would send the old one.
  const [refreshing, startRefresh] = useTransition();
  const pending = busy || refreshing;
  // W-1 / QA-09: a note typed before the page finished loading is kept.
  const noteRef = useEarlyInput<HTMLDivElement>();
  const base = `/api/v1/provider/appointments/${appointmentId}/encounter`;

  useEffect(() => {
    // Move focus to the confirmation so keyboard and screen-reader users land on the decision.
    if (confirm) document.getElementById('encounter-confirm')?.focus();
  }, [confirm]);

  async function send(method: 'POST' | 'PUT', path: string, body: unknown, after?: () => void) {
    if (pending) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    const r = await apiSend<Encounter>(method, path, body, { csrfToken });
    setBusy(false);
    if (r.ok) {
      setConfirm(null);
      after?.();
      startRefresh(() => router.refresh());
      return;
    }
    const specific = `encounter.error.${r.code}` as MessageKey;
    const general = `error.${r.code}` as MessageKey;
    setError(r.code && t(specific) !== specific ? t(specific) : r.code && t(general) !== general ? t(general) : t('error.generic'));
  }

  const statusBadge = e ? <StatusBadge label={t(`encounter.status.${e.status}` as MessageKey)} /> : null;
  const errorBox = error ? (
    <Alert tone="error">{error}</Alert>
  ) : null;

  if (!e || e.status === 'draft') {
    if (!writable && !e) return <Alert tone="info">{t('encounter.notWritable')}</Alert>;
    return (
      <Card>
        <div ref={noteRef} className="grid gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold">{t('encounter.noteLabel')}</h2>
            {statusBadge}
          </div>
          {!e ? <p>{t('encounter.notStarted')}</p> : null}
          <label htmlFor="encounter-note" className="font-medium">
            {t('encounter.noteLabel')}
          </label>
          <p id="encounter-note-help" className="text-sm">
            {t('encounter.noteHelp')}
          </p>
          <textarea
            id="encounter-note"
            aria-describedby="encounter-note-help"
            className="min-h-48 w-full rounded-xl border border-black/20 p-3"
            maxLength={20000}
            dir="auto"
            value={note}
            onChange={(ev) => setNote(ev.target.value)}
          />
          {errorBox}
          <LiveStatus>{saved ? <p>{t('encounter.saved')}</p> : null}</LiveStatus>
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={pending || note.trim().length === 0}
              onClick={() => send('PUT', base, e ? { note, version: e.version } : { note }, () => setSaved(true))}
            >
              {t('encounter.saveDraft')}
            </Button>
            {e ? (
              <Button variant="secondary" disabled={pending || note !== e.note} onClick={() => setConfirm('sign')}>
                {t('encounter.sign')}
              </Button>
            ) : null}
          </div>
          {confirm === 'sign' && e ? (
            <ConfirmPanel
              text={t('encounter.signConfirm')}
              confirmLabel={t('encounter.confirmSign')}
              cancelLabel={t('encounter.cancel')}
              busy={pending}
              onConfirm={() => send('POST', `${base}/sign`, { version: e.version })}
              onCancel={() => setConfirm(null)}
            />
          ) : null}
        </div>
        <Voided voided={view.voided} t={t} locale={locale} fmt={fmt} />
      </Card>
    );
  }

  return (
    <Card>
      <div className="grid gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">{t('encounter.noteLabel')}</h2>
          {statusBadge}
        </div>
        <p data-testid="encounter-note" className="whitespace-pre-wrap rounded-xl bg-black/5 p-3" dir="auto">
          {e.note}
        </p>
        <p className="text-sm">{t('encounter.signedAt', { when: dateTime(e.signedAt!, locale, fmt) })}</p>
        <p className="text-sm" data-testid="encounter-release-state">
          {e.releasedAt ? t('encounter.released', { when: dateTime(e.releasedAt, locale, fmt) }) : t('encounter.notReleased')}
        </p>
        {errorBox}
        <div className="flex flex-wrap gap-3">
          {!e.releasedAt ? (
            <Button disabled={pending} onClick={() => setConfirm('release')}>
              {t('encounter.release')}
            </Button>
          ) : null}
          <Button variant="ghost" disabled={pending} onClick={() => setConfirm('void')}>
            {t('encounter.void')}
          </Button>
        </div>
        {confirm === 'release' ? (
          <ConfirmPanel
            text={t('encounter.releaseConfirm')}
            confirmLabel={t('encounter.confirmRelease')}
            cancelLabel={t('encounter.cancel')}
            busy={pending}
            onConfirm={() => send('POST', `${base}/release`, { version: e.version })}
            onCancel={() => setConfirm(null)}
          />
        ) : null}
        {confirm === 'void' ? (
          <div className="grid gap-2 rounded-xl border border-black/20 p-3">
            <label htmlFor="void-reason" className="font-medium">
              {t('encounter.voidReason')}
            </label>
            <input
              id="void-reason"
              className="rounded-xl border border-black/20 p-2"
              maxLength={500}
              dir="auto"
              value={reason}
              onChange={(ev) => setReason(ev.target.value)}
            />
            <ConfirmPanel
              text={t('encounter.voidConfirm')}
              confirmLabel={t('encounter.confirmVoid')}
              cancelLabel={t('encounter.cancel')}
              busy={pending || reason.trim().length < 3}
              onConfirm={() => send('POST', `${base}/void`, { version: e.version, reason }, () => setNote(''))}
              onCancel={() => setConfirm(null)}
            />
          </div>
        ) : null}

        <section aria-labelledby="addenda-h" className="grid gap-3">
          <h3 id="addenda-h" className="font-semibold">
            {t('encounter.addenda')}
          </h3>
          <ul className="grid gap-2" data-testid="addenda">
            {view.addenda.map((a) => (
              <li key={a.id} className="grid gap-1 rounded-xl border border-black/10 p-3">
                <p className="whitespace-pre-wrap" dir="auto">
                  {a.body}
                </p>
                <p className="text-sm">{dateTime(a.createdAt, locale, fmt)}</p>
                {a.releasedAt ? (
                  <p className="text-sm">{t('encounter.released', { when: dateTime(a.releasedAt, locale, fmt) })}</p>
                ) : e.releasedAt ? (
                  <div>
                    <Button variant="secondary" disabled={pending} onClick={() => send('POST', `${base}/addenda/${a.id}/release`, { version: e.version })}>
                      {t('encounter.releaseAddendum')}
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm">{t('encounter.addendumReleaseFirst')}</p>
                )}
              </li>
            ))}
          </ul>
          <label htmlFor="addendum" className="font-medium">
            {t('encounter.addendumLabel')}
          </label>
          <textarea
            id="addendum"
            className="min-h-24 w-full rounded-xl border border-black/20 p-3"
            maxLength={5000}
            dir="auto"
            value={addendum}
            onChange={(ev) => setAddendum(ev.target.value)}
          />
          <div>
            <Button
              variant="secondary"
              disabled={pending || addendum.trim().length === 0}
              onClick={() => send('POST', `${base}/addenda`, { body: addendum, version: e.version }, () => setAddendum(''))}
            >
              {t('encounter.addAddendum')}
            </Button>
          </div>
        </section>
      </div>
      <Voided voided={view.voided} t={t} locale={locale} fmt={fmt} />
    </Card>
  );
}

function ConfirmPanel(p: {
  text: string;
  confirmLabel: string;
  cancelLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="group" aria-label={p.confirmLabel} className="grid gap-3 rounded-xl border border-amber-700/40 bg-amber-50 p-3">
      <p>{p.text}</p>
      <div className="flex flex-wrap gap-3">
        <Button id="encounter-confirm" disabled={p.busy} onClick={p.onConfirm}>
          {p.confirmLabel}
        </Button>
        <Button variant="ghost" onClick={p.onCancel}>
          {p.cancelLabel}
        </Button>
      </div>
    </div>
  );
}

function Voided({ voided, t, locale, fmt }: { voided: Encounter[]; t: ReturnType<typeof createTranslator>; locale: Locale; fmt: TenantFmt }) {
  if (voided.length === 0) return null;
  return (
    <details className="mt-4">
      <summary className="cursor-pointer font-medium">{t('encounter.voided')}</summary>
      <ul className="mt-2 grid gap-2">
        {voided.map((v) => (
          <li key={v.id} className="grid gap-1 rounded-xl border border-black/10 p-3">
            <p className="whitespace-pre-wrap line-through decoration-1" dir="auto">
              {v.note}
            </p>
            <p className="text-sm">{t('encounter.voidedReason', { reason: v.voidReason ?? '' })}</p>
            {v.voidedAt ? <p className="text-sm">{dateTime(v.voidedAt, locale, fmt)}</p> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}
