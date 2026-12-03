'use client';

import { useEffect, useReducer, useRef, useState } from 'react';
import type { Appointment, Slot } from '@hl/contracts';
import { createTranslator, type Locale } from '@hl/i18n';
import { bookingReducer, canAct, initialBookingState, isBusy, priceView, slotView } from '@hl/patient-flow';
import { Alert, Button, LiveStatus } from '@hl/ui';
import { apiSend, newIdempotencyKey, readAppointment, sendReconciled, useEarlyInput } from '@hl/web-bff/client';
import { dateTime, dayLabel, intlTag, timeOnly, type TenantFmt } from '@hl/i18n';

type Bilingual = { ar: string; en: string };

interface Props {
  locale: Locale;
  tenant: TenantFmt;
  service: { id: string; name: Bilingual; priceMinor: number; taxMinor: number; currency: string; cancellationHours: number; location: Bilingual };
  providers: { id: string; displayName: Bilingual }[];
  /** null = availability could not be loaded (error with retry), [] = no free times. */
  slots: Slot[] | null;
  /** D-22: the tenant's active branches; with more than one, the patient can narrow times to a branch. */
  branches?: { id: string; name: Bilingual }[];
  csrfToken: string;
  reschedule: { id: string; version: number } | null;
}

/**
 * Slot picker → hold → review (price, policy, hold expiry) → confirm. Keyboard: native radios/buttons only.
 * Each user intent (hold of one slot, confirm of one hold, one reschedule target) has one in-memory Idempotency-Key;
 * transport failures are retried with that key, then the server state is read back (gate 3b-11) — never a guessed result.
 */
export function BookingFlow({ locale, tenant, service, providers: allProviders, slots: allSlots, branches = [], csrfToken, reschedule }: Props) {
  const t = createTranslator(locale, tenant.country);
  const [branchId, setBranchId] = useState<string>('');
  // D-22: a chosen branch narrows the times and the clinicians to those working there.
  const slots = allSlots && branchId ? allSlots.filter((s) => s.branchId === branchId) : allSlots;
  const providers = branchId && slots ? allProviders.filter((p) => slots.some((s) => s.providerId === p.id)) : allProviders;
  const [chosenProviderId, setProviderId] = useState<string>('');
  const providerId = providers.some((p) => p.id === chosenProviderId) ? chosenProviderId : '';
  const [day, setDay] = useState<string>('');
  const rootRef = useEarlyInput<HTMLDivElement>();
  const view = slotView(slots, { providerId, day }, tenant);
  const [state, dispatch] = useReducer(bookingReducer<Appointment>, undefined, initialBookingState<Appointment>);
  const { held, error, checking } = state;
  const busy = isBusy(state);
  const blocked = !canAct(state);
  const confirmKey = useRef<string>(newIdempotencyKey());
  // One key per user intent (slot or reschedule target), kept in memory only: a retry after a lost response is a replay.
  const intentKeys = useRef(new Map<string, string>());
  const keyFor = (intent: string) => {
    let k = intentKeys.current.get(intent);
    if (!k) intentKeys.current.set(intent, (k = newIdempotencyKey()));
    return k;
  };
  const reviewRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  // Move focus after React has committed the new content (not in rAF, which can run before commit).
  useEffect(() => {
    if (held) reviewRef.current?.focus();
  }, [held]);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  // Web adapter for platform connectivity (a native adapter would use its own network API). Only `offline` blocks.
  useEffect(() => {
    const sync = () => dispatch({ type: 'connectivity', online: navigator.onLine });
    sync();
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);
  // The only place success is shown: the state machine reached `confirmed` from a server-confirmed appointment.
  useEffect(() => {
    if (state.phase === 'confirmed' && state.confirmed) window.location.assign(`/appointments/${state.confirmed.id}?confirmed=1`);
  }, [state.phase, state.confirmed]);
  const heldPrice = held ? priceView(held, locale, tenant) : null;
  const servicePrice = priceView(service, locale, tenant);
  // Local selection only (no server state). Cleared when it is no longer offered for the visible day/clinician.
  const [picked, setPicked] = useState<Slot | null>(null);
  const isPicked = (s: Slot) => picked?.providerId === s.providerId && picked.startsAt === s.startsAt;
  const current = picked && view.status === 'ready' && view.daySlots.some(isPicked) ? picked : null;
  const nameOf = (id: string) => providers.find((p) => p.id === id)?.displayName[locale] ?? '';

  async function choose(slot: Slot) {
    dispatch({ type: 'hold_started' });
    const onChecking = () => dispatch({ type: 'checking' });
    if (reschedule) {
      const target = slot.startsAt;
      const r = await sendReconciled<Appointment>('POST', `/api/v1/appointments/${reschedule.id}/reschedule`, { version: reschedule.version, startsAt: target }, {
        csrfToken,
        idempotencyKey: keyFor(`reschedule:${reschedule.id}:${reschedule.version}:${target}`),
        onChecking,
      });
      if (r.ok && r.data) return window.location.assign(`/appointments/${r.data.id}`);
      if (r.uncertain || r.code === 'STALE_VERSION') {
        // Show the true server state: if the move committed, the appointment already has the new time.
        const now = await readAppointment<Appointment>(reschedule.id);
        if (now && new Date(now.startsAt).getTime() === new Date(target).getTime()) return window.location.assign(`/appointments/${now.id}`);
      }
      return dispatch(r.uncertain ? { type: 'uncertain' } : { type: 'failed', code: r.code });
    }
    const r = await sendReconciled<Appointment>('POST', '/api/v1/appointments', { serviceId: service.id, providerId: slot.providerId, startsAt: slot.startsAt }, {
      csrfToken,
      idempotencyKey: keyFor(`hold:${slot.providerId}:${slot.startsAt}`),
      onChecking,
    });
    if (r.ok && r.data) {
      confirmKey.current = newIdempotencyKey();
      dispatch({ type: 'held', appointment: r.data });
    } else dispatch(r.uncertain ? { type: 'uncertain' } : { type: 'failed', code: r.code });
  }

  async function confirm() {
    if (!held) return;
    dispatch({ type: 'confirm_started' });
    const r = await sendReconciled<Appointment>('POST', `/api/v1/appointments/${held.id}/confirm`, { version: held.version }, {
      csrfToken,
      idempotencyKey: confirmKey.current,
      onChecking: () => dispatch({ type: 'checking' }),
    });
    if (r.ok && r.data) return dispatch({ type: 'confirmed', appointment: r.data });
    if (r.uncertain || r.code === 'STALE_VERSION') {
      const now = await readAppointment<Appointment>(held.id);
      if (now?.status === 'confirmed') return dispatch({ type: 'confirmed', appointment: now });
    }
    dispatch(r.uncertain ? { type: 'uncertain' } : { type: 'failed', code: r.code });
  }

  /** GAP-05: only leave the review once the server released the hold; otherwise say so and keep the held time visible. */
  async function release() {
    if (!held) return;
    dispatch({ type: 'release_started' });
    const r = await apiSend('POST', `/api/v1/appointments/${held.id}/cancel`, { version: held.version, reason: 'other' }, { csrfToken });
    if (r.ok) return dispatch({ type: 'released' });
    // The hold may have moved on server-side (expired by the worker → STALE_VERSION): re-read and leave if it is no longer held.
    if (r.code === 'STALE_VERSION' || r.code === 'INVALID_TRANSITION' || r.code === 'NOT_FOUND') {
      const now = await readAppointment<Appointment>(held.id);
      if (!now || now.status !== 'slot_held') return dispatch({ type: 'released' });
    }
    dispatch({ type: 'failed', code: r.code });
  }

  return (
    <div ref={rootRef} className="grid gap-5">
      <div role="status" aria-live="polite" data-testid="booking-checking">
        {checking ? <Alert tone="info">{t('book.checking')}</Alert> : null}
      </div>
      {error ? (
        <div ref={errorRef} tabIndex={-1}>
          <Alert tone="error">{t(error)}</Alert>
        </div>
      ) : null}

      {held ? (
        <section aria-labelledby="review-h" className="grid gap-3 rounded-2xl border-2 border-[var(--brand-primary)] p-5">
          <h2 id="review-h" ref={reviewRef} tabIndex={-1} className="text-xl font-semibold">
            {t('book.review')}
          </h2>
          <dl className="grid gap-2 sm:grid-cols-[max-content_1fr] sm:gap-x-6">
            <dt className="font-medium">{t('book.when')}</dt>
            <dd data-testid="review-when">{dateTime(held.startsAt, locale, tenant)}</dd>
            <dt className="font-medium">{t('book.provider')}</dt>
            <dd>{held.provider.displayName[locale]}</dd>
            <dt className="font-medium">{t('book.branch')}</dt>
            <dd data-testid="review-branch">{held.branch.name[locale]}</dd>
            <dt className="font-medium">{t('services.location')}</dt>
            <dd>{held.service.location[locale]}</dd>
            <dt className="font-medium">{t('book.total')}</dt>
            <dd data-testid="review-total">
              {heldPrice!.total}
              {heldPrice!.tax ? <span className="ms-2 text-sm">{t('services.tax', { amount: heldPrice!.tax })}</span> : null}
            </dd>
            <dt className="font-medium">{t('book.policy')}</dt>
            <dd>{t('services.cancellation', { hours: held.cancellationHours })}</dd>
          </dl>
          <p className="text-sm">{t('book.paymentNotRequired')}</p>
          <LiveStatus>{held.holdExpiresAt ? <p>{t('book.holdNotice', { time: timeOnly(held.holdExpiresAt, locale, tenant) })}</p> : null}</LiveStatus>
          {/* Persistent live region: announces the pending confirm; success is only shown after the server confirmed. */}
          <p role="status" aria-live="polite" data-testid="confirm-pending">
            {state.phase === 'confirming' ? t('book.confirming') : null}
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={confirm} disabled={blocked}>
              {t('book.confirm')}
            </Button>
            <Button variant="secondary" onClick={release} disabled={blocked}>
              {t('book.change')}
            </Button>
          </div>
        </section>
      ) : (
        <>
          {!reschedule && branches.length > 1 ? (
            <div className="grid max-w-sm gap-1">
              <label htmlFor="branch" className="font-medium">
                {t('book.branch')}
              </label>
              <select id="branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} className="min-h-11 w-full min-w-0 rounded-lg border-2 border-black/30 px-3">
                <option value="">{t('book.anyBranch')}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name[locale]}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {!reschedule && allProviders.length > 1 ? (
            <div className="grid max-w-sm gap-1">
              <label htmlFor="provider" className="font-medium">
                {t('book.provider')}
              </label>
              <select id="provider" value={providerId} onChange={(e) => setProviderId(e.target.value)} className="min-h-11 w-full min-w-0 rounded-lg border-2 border-black/30 px-3">
                <option value="">{t('book.anyProvider')}</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName[locale]}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {view.status === 'error' ? (
            <div className="grid gap-3">
              <Alert tone="error">{t('book.slotsUnavailable')}</Alert>
              <div>
                <Button variant="secondary" onClick={() => window.location.reload()}>
                  {t('book.retryTimes')}
                </Button>
              </div>
            </div>
          ) : view.status === 'empty' ? (
            <Alert tone="info">{t('book.noSlotsWeek')}</Alert>
          ) : (
            <>
              <fieldset className="grid gap-2">
                <legend className="mb-2 font-semibold">{t('book.chooseDay')}</legend>
                {/* Reference: horizontal day strip that scrolls within itself on phones (never the whole page). */}
                <div className="relative flex flex-nowrap gap-2 overflow-x-auto pb-2" data-testid="day-strip">
                  {view.days.map((d) => (
                    <label key={d} className="shrink-0 cursor-pointer">
                      <input type="radio" name="day" value={d} checked={d === view.activeDay} onChange={() => setDay(d)} className="peer sr-only" />
                      <span className="flex min-h-16 min-w-16 flex-col items-center justify-center rounded-2xl border-2 border-black/20 px-3 py-1 peer-checked:border-[var(--brand-primary-strong)] peer-checked:bg-[var(--brand-primary)] peer-checked:text-[var(--brand-on-primary)] peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--brand-primary-strong)]">
                        {/* Reference chip: weekday above a large day number; the full date is read out for assistive tech. */}
                        <span aria-hidden="true" className="text-xs">
                          {new Intl.DateTimeFormat(intlTag(locale, tenant.country), { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))}
                        </span>
                        <span aria-hidden="true" data-testid="day-number" className="text-xl font-bold leading-none">
                          {new Intl.DateTimeFormat(intlTag(locale, tenant.country), { day: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T12:00:00Z`))}
                        </span>
                        <span className="sr-only">{dayLabel(d, locale, tenant)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <section aria-labelledby="times-h">
                <h2 id="times-h" className="mb-2 font-semibold">
                  {t('book.chooseTime')}
                </h2>
                <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-testid="slot-list">
                    {view.daySlots.map((s) => (
                      <li key={`${s.providerId}-${s.startsAt}`}>
                        <button
                          type="button"
                          disabled={blocked}
                          aria-pressed={isPicked(s)}
                          onClick={() => setPicked(s)}
                          className={`flex min-h-11 w-full flex-col items-center justify-center rounded-xl border-2 border-[var(--brand-primary-strong)] px-2 py-1 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary-strong)] disabled:opacity-60 ${
                            isPicked(s) ? 'bg-[var(--brand-primary)] text-[var(--brand-on-primary)]' : 'text-[var(--brand-primary-strong)] hover:bg-black/5'
                          }`}
                        >
                          <span className="font-semibold">{timeOnly(s.startsAt, locale, tenant)}</span>
                          {!providerId && providers.length > 1 ? <span className="text-xs">{nameOf(s.providerId)}</span> : null}
                        </button>
                      </li>
                    ))}
                </ul>
              </section>
            </>
          )}
          {/* Reference: price and the next step in a bar above the tab bar. Selecting a time is local only; the server
              hold (or reschedule) happens on Continue, so nothing is reserved until the patient confirms the choice. */}
          <div className="sticky bottom-24 z-10 flex items-center justify-between gap-3 rounded-2xl border border-black/10 bg-white p-3 shadow-lg md:bottom-4">
            <div className="min-w-0" data-testid="booking-price">
              <p className="text-sm">{t('book.total')}</p>
              <p className="font-bold text-[var(--brand-primary-strong)]">{servicePrice.total}</p>
            </div>
            <Button data-testid="booking-continue" onClick={() => current && choose(current)} disabled={blocked || !current}>
              {current ? t('book.continueWith', { time: timeOnly(current.startsAt, locale, tenant) }) : t('book.selectTimeFirst')}
            </Button>
          </div>
          <LiveStatus>{busy ? <p>{t('book.holding')}</p> : null}</LiveStatus>
        </>
      )}
    </div>
  );
}
