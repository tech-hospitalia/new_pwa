/** PostgreSQL deadlock (40P01): one of two transactions is aborted and fully rolled back. */
const DEADLOCK = '40P01';

/**
 * Runs a whole database transaction again once when PostgreSQL picked it as a deadlock victim. Two concurrent writes of
 * overlapping bookings can deadlock while checking the exclusion constraint; the retry then sees the committed winner and
 * fails with the proper slot conflict. Safe because the aborted transaction (including its idempotency record) left nothing.
 */
export async function retryOnDeadlock<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if ((e as { code?: string } | null)?.code !== DEADLOCK || i >= attempts) throw e;
    }
  }
}
