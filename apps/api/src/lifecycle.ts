import type { EventEmitter } from 'node:events';

/** E-13: stop background loops (outbox, retention) on the first SIGTERM/SIGINT, so no new batch starts while the process drains. */
export function stopOnSignals(stops: ReadonlyArray<() => void>, proc: Pick<EventEmitter, 'once'> = process): void {
  let done = false;
  const stopAll = () => {
    if (done) return;
    done = true;
    for (const s of stops) s();
  };
  proc.once('SIGTERM', stopAll);
  proc.once('SIGINT', stopAll);
}

/** E-13: the ALB keeps idle connections for 60 s; the server must keep them longer, or the ALB reuses a closed socket (502). */
export const KEEP_ALIVE_TIMEOUT_MS = 65_000;
