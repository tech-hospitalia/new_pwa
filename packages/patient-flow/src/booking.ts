import type { BookingStatus } from '@hl/contracts';
import { catalogueKeys, type MessageKey } from '@hl/i18n';

/**
 * Booking flow state machine shared by every renderer (web today; a native adapter later). Pure: no DOM, no React,
 * no network. Renderers dispatch what the server said; the machine never assumes success (CLAUDE.md §6: success only
 * after a server-confirmed result, uncertain transport is read back, never guessed).
 */
export type BookingPhase = 'choosing' | 'holding' | 'reviewing' | 'confirming' | 'releasing' | 'confirmed';

export interface BookingState<A> {
  phase: BookingPhase;
  /** The server-held appointment under review; null while choosing. */
  held: A | null;
  /** Server-confirmed appointment; set only when the server returned status `confirmed`. */
  confirmed: A | null;
  /** Lost-response reconciliation is running (same Idempotency-Key retries). */
  checking: boolean;
  error: MessageKey | null;
  /** Platform connectivity as reported by the renderer (web: online/offline events). */
  offline: boolean;
}

export type BookingAction<A> =
  | { type: 'hold_started' }
  | { type: 'held'; appointment: A }
  | { type: 'confirm_started' }
  | { type: 'confirmed'; appointment: A }
  | { type: 'release_started' }
  | { type: 'released' }
  | { type: 'checking' }
  | { type: 'uncertain' }
  | { type: 'failed'; code?: string | undefined }
  | { type: 'connectivity'; online: boolean };

export const initialBookingState = <A>(): BookingState<A> => ({
  phase: 'choosing',
  held: null,
  confirmed: null,
  checking: false,
  error: null,
  offline: false,
});

const KNOWN = new Set<string>(catalogueKeys.en);

/** Server error code → message key. Unknown codes fall back to the generic message (never a raw key). */
export function errorKey(code?: string): MessageKey {
  if (code === 'SLOT_UNAVAILABLE') return 'book.slotTaken';
  const key = `error.${code}`;
  return code && KNOWN.has(key) ? (key as MessageKey) : 'error.generic';
}

export const statusKey = (status: BookingStatus): MessageKey => `status.${status}` as MessageKey;

export const isBusy = (s: BookingState<unknown>) => s.phase === 'holding' || s.phase === 'confirming' || s.phase === 'releasing';
/** A new user intent may start: nothing in flight and the device is not offline. */
export const canAct = (s: BookingState<unknown>) => !isBusy(s) && !s.offline && s.phase !== 'confirmed';

const settled = <A>(s: BookingState<A>): BookingPhase => (s.held ? 'reviewing' : 'choosing');

export function bookingReducer<A extends { status: string }>(s: BookingState<A>, a: BookingAction<A>): BookingState<A> {
  switch (a.type) {
    case 'hold_started':
      return { ...s, phase: 'holding', error: null, checking: false };
    case 'held':
      return { ...s, phase: 'reviewing', held: a.appointment, error: null, checking: false };
    case 'confirm_started':
      return { ...s, phase: 'confirming', error: null, checking: false };
    case 'confirmed':
      return a.appointment.status === 'confirmed'
        ? { ...s, phase: 'confirmed', confirmed: a.appointment, checking: false, error: null }
        : { ...s, phase: settled(s), checking: false, error: 'error.generic' };
    case 'release_started':
      return { ...s, phase: 'releasing', error: null };
    case 'released':
      return { ...s, phase: 'choosing', held: null, error: null };
    case 'checking':
      return { ...s, checking: true };
    case 'uncertain':
      return { ...s, phase: settled(s), checking: false, error: 'book.uncertain' };
    case 'failed':
      if (s.phase === 'confirming' && a.code === 'SLOT_UNAVAILABLE') return { ...s, phase: 'choosing', held: null, checking: false, error: 'book.holdExpired' };
      return { ...s, phase: settled(s), checking: false, error: errorKey(a.code) };
    case 'connectivity':
      return { ...s, offline: !a.online };
  }
}
