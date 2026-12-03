'use client';

import { useEffect, useState } from 'react';

/**
 * Back/forward privacy (ADR-0010 §4). When a page enters the back/forward cache its content is hidden first, so the
 * stored snapshot shows nothing private. On restore it reloads: the server re-checks the session (signed out, expired
 * or revoked → no private content), and offline navigations get the generic offline page from the service worker.
 */
export function HistoryPrivacyGuard() {
  useEffect(() => {
    const hide = (e: PageTransitionEvent) => {
      if (e.persisted) document.documentElement.setAttribute('data-privacy-hidden', '');
    };
    const restore = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      document.documentElement.setAttribute('data-privacy-hidden', '');
      window.location.reload();
    };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    };
  }, []);
  return null;
}

/** Registers the static-only service worker and offers a user-controlled reload when a new version is waiting. */
export function PwaRegister({ updateLabel, reloadLabel }: { updateLabel: string; reloadLabel: string }) {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        // Only an update (a worker already controls the page) needs the prompt; the first install activates silently.
        if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const sw = reg.installing;
          sw?.addEventListener('statechange', () => {
            if (sw.state === 'installed' && navigator.serviceWorker.controller) setWaiting(sw);
          });
        });
      })
      .catch(() => undefined);
  }, []);
  if (!waiting) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-black/20 bg-white p-3" data-testid="pwa-update">
      <span>{updateLabel}</span>
      <button
        type="button"
        className="min-h-11 rounded-lg border-2 border-[var(--brand-primary-strong)] px-3 font-semibold text-[var(--brand-primary-strong)]"
        onClick={() => {
          // Reload only because the user asked for the update: never mid-form, never on the first install's claim.
          navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
          waiting.postMessage({ type: 'SKIP_WAITING' });
        }}
      >
        {reloadLabel}
      </button>
    </div>
  );
}

/** Announces loss of connectivity. Writes are online-only: nothing is queued while offline. */
export function OfflineNotice({ label }: { label: string }) {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return (
    <div role="status" aria-live="polite" data-testid="offline-notice">
      {offline ? <p className="rounded-xl bg-amber-100 p-3 text-amber-950">{label}</p> : null}
    </div>
  );
}

/** Removes every Cache Storage entry of this origin (sign-out); the server also sends Clear-Site-Data. */
export async function clearOriginCaches(): Promise<void> {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: 'CLEAR' });
    if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
  } catch {
    /* best effort; server-side revocation already happened */
  }
}
