'use client';

import { useState } from 'react';
import { clearOriginCaches } from './pwa-client.js';

/** Revokes the server session (CSRF-protected), clears Cache Storage, then replaces history so no client state survives (AT15). */
export function SignOutButton({ label, csrfToken }: { label: string; csrfToken: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'x-csrf-token': csrfToken }, credentials: 'same-origin' });
        } finally {
          await clearOriginCaches();
          window.location.replace('/');
        }
      }}
      className="min-h-11 rounded-lg border-2 border-[var(--brand-on-primary)] px-3 font-semibold"
    >
      {label}
    </button>
  );
}
