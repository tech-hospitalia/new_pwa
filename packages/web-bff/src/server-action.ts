import { useCallback, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { createTranslator, MessageKey } from '@hl/i18n';
import type { ApiOutcome } from './client.js';

/**
 * ADR-0019 §4 (W-3, W-12): one write pattern for the web apps. `run` sends one write; when it should show the new server state
 * the page refresh starts as a transition in the same tick that clears `busy`, so `pending` never drops between the response and
 * the refreshed version. Controls disabled with `pending` are therefore never offered with the old version — the stale-save race
 * of QA-11, QA-16 and QA-18. `refresh` is the same guarded refresh for paths that need it without a write.
 */
export function useServerAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const refresh = useCallback(() => startRefresh(() => router.refresh()), [router]);
  const run = useCallback(
    async <T>(send: () => Promise<ApiOutcome<T>>, refreshWhen: (r: ApiOutcome<T>) => boolean = (r) => r.ok): Promise<ApiOutcome<T>> => {
      setBusy(true);
      let r: ApiOutcome<T>;
      try {
        r = await send();
      } catch {
        r = { ok: false, status: 0, code: 'NETWORK' };
      }
      if (refreshWhen(r)) refresh();
      setBusy(false);
      return r;
    },
    [refresh],
  );
  return { pending: busy || refreshing, run, refresh };
}

/** The translated message for an API error code, or the generic message when the catalogue has none. */
export function errorMessage(t: ReturnType<typeof createTranslator>, code?: string): string {
  const k = `error.${code}` as MessageKey;
  return code && t(k) !== k ? t(k) : t('error.generic');
}
