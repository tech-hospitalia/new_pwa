'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { createTranslator, type Locale, type MessageKey } from '@hl/i18n';
import { Alert, Button } from '@hl/ui';
import { apiSend, useEarlyInput } from '@hl/web-bff/client';

interface Rule {
  weekday: number;
  startMinute: number;
  endMinute: number;
  validFrom?: string;
  validUntil?: string | null;
  branchId?: string;
}
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** "HH:MM" → minutes; null when empty or malformed (never silently 00:00). */
const toMinute = (t: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** 0 = Sunday … 6 = Saturday (PostgreSQL day of week), named in the viewer's language. */
const dayName = (wd: number, locale: Locale) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + wd)));

/**
 * GAP-01: weekly working hours for one clinician, one period per day, saved through PUT /admin/providers/:id/availability with
 * the content version last read (a concurrent change → STALE_VERSION, never a silent overwrite). Schedules the form cannot
 * represent (several periods in a day, dated periods) are shown read-only so they are never lost by saving.
 */
/** D-22: active branches of the tenant; with more than one, each working day names its branch. */
type BranchOption = { id: string; name: { ar: string; en: string }; isDefault: boolean };

export function WorkingHoursForm({
  providerId,
  rules,
  version,
  branches = [],
  csrfToken,
  locale,
}: {
  providerId: string;
  rules: Rule[];
  version: string;
  branches?: BranchOption[];
  csrfToken: string;
  locale: Locale;
}) {
  const t = createTranslator(locale);
  const router = useRouter();
  const uid = useId();
  const perDay = (wd: number) => rules.filter((x) => x.weekday === wd);
  const defaultBranch = branches.find((b) => b.isDefault)?.id ?? '';
  const today = new Date().toISOString().slice(0, 10);
  const representable = [0, 1, 2, 3, 4, 5, 6].every((wd) => perDay(wd).length <= 1) && rules.every((r) => !r.validUntil && (!r.validFrom || r.validFrom.slice(0, 10) <= today));
  const initial = Array.from({ length: 7 }, (_, wd) => {
    const r = perDay(wd)[0];
    return { on: !!r, from: toTime(r?.startMinute ?? 540), until: toTime(r?.endMinute ?? 780), branchId: r?.branchId ?? defaultBranch };
  });
  const [days, setDays] = useState(initial);
  const [busy, setBusy] = useState(false);
  // QA-16: after a save or a conflict the page refreshes to the new version; until it arrives Save would resend the old one.
  const [refreshing, startRefresh] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const boxRef = useEarlyInput<HTMLDetailsElement>();
  // After a save or a stale conflict the page refreshes: show the server's current rules (keep the message).
  const initialKey = JSON.stringify(initial);
  useEffect(() => {
    setDays(JSON.parse(initialKey) as typeof initial);
  }, [version, initialKey]);

  async function save() {
    for (const [wd, d] of days.entries()) {
      if (!d.on) continue;
      const a = toMinute(d.from);
      const b = toMinute(d.until);
      if (a === null || b === null) return setMsg({ ok: false, text: t('admin.hours.empty', { day: dayName(wd, locale) }) });
      if (b <= a) return setMsg({ ok: false, text: t('admin.hours.invalid', { day: dayName(wd, locale) }) });
    }
    setBusy(true);
    const body = {
      rules: days.flatMap((d, wd) =>
        d.on ? [{ weekday: wd, startMinute: toMinute(d.from)!, endMinute: toMinute(d.until)!, ...(d.branchId ? { branchId: d.branchId } : {}) }] : [],
      ),
      expectedVersion: version,
    };
    const r = await apiSend('PUT', `/api/v1/admin/providers/${providerId}/availability`, body, { csrfToken });
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, text: t('admin.hours.saved') });
      startRefresh(() => router.refresh());
    } else if (r.code === 'STALE_VERSION') {
      setMsg({ ok: false, text: t('admin.hours.stale') });
      startRefresh(() => router.refresh());
    } else {
      const k = `error.${r.code}` as MessageKey;
      setMsg({ ok: false, text: r.code && t(k) !== k ? t(k) : t('error.generic') });
    }
  }

  return (
    <details ref={boxRef}>
      <summary className="cursor-pointer font-medium">{t('admin.hours.title')}</summary>
      <div className="mt-2 grid gap-2">
        <p className="text-sm">{t('admin.hours.help')}</p>
        {!representable ? <Alert tone="info">{t('admin.hours.readOnly')}</Alert> : null}
        {days.map((d, wd) => {
          const name = dayName(wd, locale);
          const set = (patch: Partial<typeof d>) => setDays(days.map((x, i) => (i === wd ? { ...x, ...patch } : x)));
          return (
            <div key={wd} className="flex flex-wrap items-center gap-3">
              <label className="flex min-h-11 w-40 items-center gap-2">
                <input type="checkbox" className="h-5 w-5" disabled={!representable} checked={d.on} onChange={(e) => set({ on: e.target.checked })} />
                {name}
              </label>
              <label htmlFor={`${uid}-${wd}-from`} className="sr-only">
                {t('admin.hours.from', { day: name })}
              </label>
              <input id={`${uid}-${wd}-from`} type="time" step={900} required={d.on} disabled={!d.on || !representable} value={d.from} onChange={(e) => set({ from: e.target.value })} className="rounded-xl border border-black/20 p-2" />
              <span aria-hidden="true">–</span>
              <label htmlFor={`${uid}-${wd}-until`} className="sr-only">
                {t('admin.hours.until', { day: name })}
              </label>
              <input id={`${uid}-${wd}-until`} type="time" step={900} required={d.on} disabled={!d.on || !representable} value={d.until} onChange={(e) => set({ until: e.target.value })} className="rounded-xl border border-black/20 p-2" />
              {branches.length > 1 ? (
                <>
                  <label htmlFor={`${uid}-${wd}-branch`} className="sr-only">
                    {t('admin.hours.branch', { day: name })}
                  </label>
                  <select
                    id={`${uid}-${wd}-branch`}
                    disabled={!d.on || !representable}
                    value={d.branchId}
                    onChange={(e) => set({ branchId: e.target.value })}
                    className="min-h-11 rounded-xl border border-black/20 p-2"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name[locale]}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
            </div>
          );
        })}
        {/* Success is announced politely; an error Alert carries role=alert itself. */}
        <div role="status">{msg?.ok ? <Alert tone="success">{msg.text}</Alert> : null}</div>
        {msg && !msg.ok ? <Alert tone="error">{msg.text}</Alert> : null}
        <div>
          <Button variant="secondary" disabled={busy || refreshing || !representable} onClick={save}>
            {t('admin.hours.save')}
          </Button>
        </div>
      </div>
    </details>
  );
}
