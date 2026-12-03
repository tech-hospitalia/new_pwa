import { describe, expect, it } from 'vitest';
import { slotView } from './slots.js';

const fmt = { country: 'EG', timezone: 'Africa/Cairo', currency: 'EGP' };
const P1 = '00000000-0000-4000-8000-0000000000a1';
const P2 = '00000000-0000-4000-8000-0000000000a2';
const B1 = '00000000-0000-4000-8000-0000000000b1';
// Synthetic slots. 22:30Z on the 1st is already the 2nd in Cairo (UTC+2).
const slots = [
  { providerId: P1, startsAt: '2026-12-01T08:00:00Z', endsAt: '2026-12-01T08:30:00Z', branchId: B1 },
  { providerId: P2, startsAt: '2026-12-01T09:00:00Z', endsAt: '2026-12-01T09:30:00Z', branchId: B1 },
  { providerId: P1, startsAt: '2026-12-01T22:30:00Z', endsAt: '2026-12-01T23:00:00Z', branchId: B1 },
];

describe('slotView', () => {
  it('a failed availability load is an error, not an empty week', () => {
    expect(slotView(null, { providerId: '', day: '' }, fmt)).toEqual({ status: 'error' });
  });
  it('no slots (or none for the chosen clinician) is empty', () => {
    expect(slotView([], { providerId: '', day: '' }, fmt)).toEqual({ status: 'empty' });
    expect(slotView(slots.slice(1, 2), { providerId: P1, day: '' }, fmt)).toEqual({ status: 'empty' });
  });
  it('groups by tenant-local day, filters by clinician, falls back to the first day', () => {
    const v = slotView(slots, { providerId: '', day: 'nonsense' }, fmt);
    expect(v).toEqual({ status: 'ready', days: ['2026-12-01', '2026-12-02'], activeDay: '2026-12-01', daySlots: slots.slice(0, 2) });
    const p1 = slotView(slots, { providerId: P1, day: '2026-12-02' }, fmt);
    expect(p1).toEqual({ status: 'ready', days: ['2026-12-01', '2026-12-02'], activeDay: '2026-12-02', daySlots: [slots[2]] });
  });
});
