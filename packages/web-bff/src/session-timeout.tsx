'use client';

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { SESSION_LIMITS, SESSION_WARNING_MS, type Surface } from '@hl/domain';
import { Icon } from '@hl/ui';
import { pendingWrites, SERVER_ACTIVITY_EVENT, WRITES_SETTLED_EVENT } from './client.js';

/** How long the sign-out announcement is given before the page reloads (D-62: 1.5–2 s). */
export const ANNOUNCE_BEFORE_RELOAD_MS = 1_800;
/** Local activity restarts the clock at most this often, and touches the server at most once a minute (the server's own cadence). */
const ACTIVITY_DEBOUNCE_MS = 5_000;
const SERVER_TOUCH_MS = 60_000;
/** Non-PHI flag so the reloaded (signed-out) page can announce why. */
const SIGNED_OUT_FLAG = 'hl:signed-out-idle';

type Copy = { title: string; text: string; stayLabel: string; signedOut: string; stayError: string };

/**
 * D-50 (ADR-0013 §4; WCAG 2.2 SC 2.2.1) with the D-62 review fixes. On the clinician and admin sites a modal dialog warns 2 minutes before
 * the inactivity limit. The clock restarts on page load, on answered API writes, on local activity while the dialog is closed (debounced;
 * it also touches the server so the server's idle clock moves too), and on a successful "Stay signed in". Only "Stay signed in" or the
 * expiry dismisses the dialog; Escape does not. At the limit the sign-out is announced, then the page reloads ~1.8 s later — never while a
 * save is in flight. The server is the authority on expiry; this makes it visible in time.
 */
export function SessionTimeoutNotice({ surface, copy }: { surface: Exclude<Surface, 'patient'>; copy: Copy }) {
  const idleMs = SESSION_LIMITS[surface].idleMs;
  const [warn, setWarn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [announce, setAnnounce] = useState('');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const warnRef = useRef(false);
  const lastActivity = useRef(0);
  const lastTouch = useRef(Date.now());
  const returnFocus = useRef<Element | null>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();

  const signOut = useCallback(() => {
    timers.current.forEach(clearTimeout);
    setAnnounce(copy.signedOut);
    try {
      sessionStorage.setItem(SIGNED_OUT_FLAG, '1');
    } catch {
      /* storage unavailable: the reloaded page simply shows the signed-out state */
    }
    const reload = () => {
      if (pendingWrites() > 0) return window.addEventListener(WRITES_SETTLED_EVENT, () => setTimeout(reload, 0), { once: true });
      window.location.reload();
    };
    timers.current = [setTimeout(reload, ANNOUNCE_BEFORE_RELOAD_MS)];
  }, [copy.signedOut]);

  const restart = useCallback(() => {
    timers.current.forEach(clearTimeout);
    warnRef.current = false;
    setWarn(false);
    setError(false);
    timers.current = [
      setTimeout(() => {
        returnFocus.current = document.activeElement;
        warnRef.current = true;
        setWarn(true);
      }, idleMs - SESSION_WARNING_MS),
      setTimeout(signOut, idleMs),
    ];
  }, [idleMs, signOut]);

  useEffect(() => {
    restart();
    const onServer = () => {
      lastTouch.current = Date.now();
      if (!warnRef.current) restart();
    };
    const onActivity = () => {
      if (warnRef.current) return; // while the dialog is open only "Stay signed in" counts (D-62 ruling)
      const now = Date.now();
      if (now - lastActivity.current < ACTIVITY_DEBOUNCE_MS) return;
      lastActivity.current = now;
      restart();
      if (now - lastTouch.current >= SERVER_TOUCH_MS) {
        lastTouch.current = now;
        void fetch('/api/v1/me', { credentials: 'same-origin', cache: 'no-store' }).catch(() => undefined);
      }
    };
    window.addEventListener(SERVER_ACTIVITY_EVENT, onServer);
    window.addEventListener('pointerdown', onActivity, { capture: true, passive: true });
    window.addEventListener('keydown', onActivity, { capture: true });
    // Armed marker (D-59 pattern): the inactivity clock is running; tests wait for it before moving time.
    document.documentElement.dataset.sessionWatch = 'armed';
    return () => {
      timers.current.forEach(clearTimeout);
      window.removeEventListener(SERVER_ACTIVITY_EVENT, onServer);
      window.removeEventListener('pointerdown', onActivity, { capture: true });
      window.removeEventListener('keydown', onActivity, { capture: true });
      delete document.documentElement.dataset.sessionWatch;
    };
  }, [restart]);

  // Focus moves into the dialog after it has rendered (not autoFocus alone, which hydration can skip).
  useEffect(() => {
    if (warn) stayRef.current?.focus();
  }, [warn]);

  async function stay() {
    setBusy(true);
    setError(false);
    const r = await fetch('/api/v1/me', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    setBusy(false);
    if (r?.ok) {
      lastTouch.current = Date.now();
      const back = returnFocus.current;
      restart();
      const target = back instanceof HTMLElement && back.isConnected ? back : document.querySelector<HTMLElement>('main, [role="main"]');
      target?.focus();
    } else if (r?.status === 401) signOut();
    else setError(true); // network or 5xx: keep the dialog, keep the countdown running
  }

  // Focus trap: Tab and Shift+Tab stay inside; Escape does nothing.
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusable = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'));
    if (!focusable.length) return e.preventDefault();
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  return (
    <>
      <div data-testid="session-announcer" aria-live="assertive" className="sr-only">
        {announce}
      </div>
      {warn ? (
        <div className="fixed inset-0 z-[100] flex items-end justify-center bg-slate-900/40 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={textId}
            onKeyDown={onKeyDown}
            className={`grid w-full max-w-md gap-3 border border-[#E2E8F0] bg-white p-5 text-start shadow-[0_1px_3px_rgba(15,23,42,0.08),0_8px_24px_rgba(15,23,42,0.12)] ${surface === 'admin' ? 'rounded-lg' : 'rounded-2xl'}`}
          >
            <h2 id={titleId} className="flex items-center gap-2 text-lg font-semibold">
              <Icon name="clock" className="size-5 shrink-0" />
              {copy.title}
            </h2>
            <p id={textId} className="leading-relaxed">
              {copy.text}
            </p>
            {error ? (
              <p role="alert" className="text-sm text-red-800">
                {copy.stayError}
              </p>
            ) : null}
            <button
              ref={stayRef}
              type="button"
              disabled={busy}
              onClick={stay}
              className="min-h-12 rounded-xl bg-[var(--brand-primary)] px-4 font-semibold text-[var(--brand-on-primary)] outline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)] disabled:opacity-60"
            >
              {copy.stayLabel}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}

/** D-62 (F2): after the inactivity reload, the signed-out page announces why (assertive), once. */
export function SignedOutAnnouncer({ message }: { message: string }) {
  const [text, setText] = useState('');
  useEffect(() => {
    try {
      if (sessionStorage.getItem(SIGNED_OUT_FLAG)) {
        sessionStorage.removeItem(SIGNED_OUT_FLAG);
        setText(message);
      }
    } catch {
      /* storage unavailable */
    }
  }, [message]);
  return (
    <div data-testid="session-signed-out" aria-live="assertive" className={text ? 'mx-auto max-w-5xl px-4 pt-3 text-sm font-medium' : 'sr-only'}>
      {text}
    </div>
  );
}
