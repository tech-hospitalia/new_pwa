/**
 * Duo MR!1 finding: every unauthenticated request with an unknown or malformed Host wrote a row to the append-only
 * `audit_events` table, so a request loop could grow it without bound. This keeps at most one row per key (reason + host)
 * per window and at most `perWindow` rows in total per window; the next recorded row for a key carries how many were
 * suppressed. Memory is bounded by `maxKeys`. Per-process, like the rate limiter.
 */
export class DenialSampler {
  private readonly keys = new Map<string, { windowStart: number; suppressed: number }>();
  private windowStart = -Infinity;
  private recordedInWindow = 0;

  constructor(private readonly o: { windowMs: number; perWindow: number; maxKeys: number }) {}

  get size(): number {
    return this.keys.size;
  }

  take(key: string, now = Date.now()): { record: boolean; suppressed: number } {
    if (now - this.windowStart >= this.o.windowMs) {
      this.windowStart = now;
      this.recordedInWindow = 0;
    }
    const cur = this.keys.get(key);
    const fresh = !cur || now - cur.windowStart >= this.o.windowMs;
    if (fresh && this.recordedInWindow < this.o.perWindow) {
      const suppressed = cur?.suppressed ?? 0;
      this.keys.delete(key); // re-insert so Map order reflects recency
      this.keys.set(key, { windowStart: now, suppressed: 0 });
      this.recordedInWindow += 1;
      this.evict();
      return { record: true, suppressed };
    }
    if (cur) cur.suppressed += 1;
    else {
      this.keys.set(key, { windowStart: -Infinity, suppressed: 1 });
      this.evict();
    }
    return { record: false, suppressed: 0 };
  }

  /** Drops the least recently recorded keys beyond maxKeys (their suppressed counts are lost, which is acceptable). */
  private evict(): void {
    while (this.keys.size > this.o.maxKeys) this.keys.delete(this.keys.keys().next().value!);
  }
}
