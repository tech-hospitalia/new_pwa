import { describe, expect, it } from 'vitest';
import { BOOKING_STATUSES } from '@hl/contracts';
import { catalogueKeys } from '@hl/i18n';
import { bookingReducer, canAct, errorKey, initialBookingState, isBusy, statusKey, type BookingState } from './booking.js';

type A = { id: string; status: string };
const held: A = { id: 'syn-1', status: 'slot_held' };
const run = (actions: Parameters<typeof bookingReducer<A>>[1][], from: BookingState<A> = initialBookingState()) =>
  actions.reduce((s, a) => bookingReducer(s, a), from);

describe('booking state machine (platform-neutral)', () => {
  it('hold → review: busy while holding, review once the server returns the hold', () => {
    const holding = run([{ type: 'hold_started' }]);
    expect([holding.phase, isBusy(holding)]).toEqual(['holding', true]);
    const reviewing = bookingReducer(holding, { type: 'held', appointment: held });
    expect([reviewing.phase, reviewing.held, isBusy(reviewing), reviewing.error]).toEqual(['reviewing', held, false, null]);
  });

  it('success only when the server returns a confirmed appointment', () => {
    const s = run([{ type: 'hold_started' }, { type: 'held', appointment: held }, { type: 'confirm_started' }]);
    expect([s.phase, isBusy(s)]).toEqual(['confirming', true]);
    expect(bookingReducer(s, { type: 'confirmed', appointment: { id: 'syn-1', status: 'confirmed' } }).phase).toBe('confirmed');
    const notConfirmed = bookingReducer(s, { type: 'confirmed', appointment: { id: 'syn-1', status: 'slot_held' } });
    expect([notConfirmed.phase, notConfirmed.error, notConfirmed.held]).toEqual(['reviewing', 'error.generic', held]);
  });

  it('hold lost at confirm (SLOT_UNAVAILABLE) returns to the picker with "hold expired"', () => {
    const s = run([{ type: 'hold_started' }, { type: 'held', appointment: held }, { type: 'confirm_started' }, { type: 'failed', code: 'SLOT_UNAVAILABLE' }]);
    expect([s.phase, s.held, s.error]).toEqual(['choosing', null, 'book.holdExpired']);
  });

  it('slot taken while holding keeps the picker and says so', () => {
    const s = run([{ type: 'hold_started' }, { type: 'failed', code: 'SLOT_UNAVAILABLE' }]);
    expect([s.phase, s.held, s.error]).toEqual(['choosing', null, 'book.slotTaken']);
  });

  it('checking is shown during reconciliation and an uncertain result never claims success', () => {
    const s = run([{ type: 'hold_started' }, { type: 'held', appointment: held }, { type: 'confirm_started' }, { type: 'checking' }]);
    expect(s.checking).toBe(true);
    const u = bookingReducer(s, { type: 'uncertain' });
    expect([u.phase, u.checking, u.error, u.held]).toEqual(['reviewing', false, 'book.uncertain', held]);
  });

  it('release returns to the picker only after the server released the hold', () => {
    const s = run([{ type: 'hold_started' }, { type: 'held', appointment: held }, { type: 'release_started' }]);
    expect([s.phase, s.held]).toEqual(['releasing', held]);
    expect(bookingReducer(s, { type: 'failed', code: 'INTERNAL' })).toMatchObject({ phase: 'reviewing', held, error: 'error.generic' });
    expect(bookingReducer(s, { type: 'released' })).toMatchObject({ phase: 'choosing', held: null, error: null });
  });

  it('offline blocks new actions without discarding the hold', () => {
    const s = run([{ type: 'hold_started' }, { type: 'held', appointment: held }, { type: 'connectivity', online: false }]);
    expect([s.offline, canAct(s), s.held]).toEqual([true, false, held]);
    expect(canAct(bookingReducer(s, { type: 'connectivity', online: true }))).toBe(true);
  });
});

describe('message keys', () => {
  it('maps known error codes, never returns an unknown key', () => {
    expect(errorKey('SLOT_UNAVAILABLE')).toBe('book.slotTaken');
    expect(errorKey('HOLD_LIMIT')).toBe('error.HOLD_LIMIT');
    expect(errorKey('NOT_A_REAL_CODE')).toBe('error.generic');
    expect(errorKey(undefined)).toBe('error.generic');
  });
  it('every booking status has a catalogue key in both locales', () => {
    for (const s of BOOKING_STATUSES) {
      expect(catalogueKeys.en).toContain(statusKey(s));
      expect(catalogueKeys.ar).toContain(statusKey(s));
    }
  });
});
