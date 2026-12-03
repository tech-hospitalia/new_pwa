import { createTranslator } from '@hl/i18n';
import { RetryButton } from './retry-button';

/**
 * Generic offline page (ADR-0010): the only HTML the service worker stores. Bilingual, no tenant data beyond the
 * public colour tokens of the root layout, no user data, no links that would need the network to make sense.
 */
export default function OfflinePage() {
  const en = createTranslator('en');
  const ar = createTranslator('ar');
  return (
    <main id="main" className="mx-auto grid max-w-xl gap-6 p-6">
      <section lang="ar" dir="rtl" className="grid gap-2">
        <h1 className="text-2xl font-bold">{ar('offline.title')}</h1>
        <p>{ar('offline.body')}</p>
      </section>
      <section lang="en" dir="ltr" className="grid gap-2">
        <h2 className="text-xl font-bold">{en('offline.title')}</h2>
        <p>{en('offline.body')}</p>
      </section>
      <RetryButton label={`${ar('offline.retry')} · ${en('offline.retry')}`} />
    </main>
  );
}
