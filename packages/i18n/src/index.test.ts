import { describe, expect, it } from 'vitest';
import { catalogueKeys, direction, formatDateTime, formatMoney, translate } from './index.js';

describe('i18n', () => {
  it('ar and en catalogues have identical keys and no empty strings', () => {
    expect([...catalogueKeys.ar].sort()).toEqual([...catalogueKeys.en].sort());
    const values = { name: 'x', date: 'y', minutes: 1, amount: 'z', hours: 2, authority: 'a', service: 's', time: 't', version: 'v', role: 'r', code: 'c', when: 'w', reason: 'q', pair: 'p', ratio: 1, id: 'i', day: 'd', count: 3, type: 'k', until: 'u', fg: 'f', bg: 'b' };
    for (const k of catalogueKeys.ar) {
      expect(translate('ar', k as never, values).length).toBeGreaterThan(0);
      expect(translate('en', k as never, values).length).toBeGreaterThan(0);
    }
  });
  it('missing keys fall back to the key instead of throwing (callers compare t(key) !== key to choose a generic message)', () => {
    expect(translate('en', 'error.NOT_A_REAL_CODE' as never)).toBe('error.NOT_A_REAL_CODE');
    expect(translate('ar', 'error.NOT_A_REAL_CODE' as never)).toBe('error.NOT_A_REAL_CODE');
  });
  it('D-34: search result counts use the correct Arabic plural forms (1, 2, 3–10, 11–99)', () => {
    const ar = (count: number) => translate('ar', 'patients.search.found', { count });
    expect(ar(1)).toBe('تم العثور على مريض واحد');
    expect(ar(2)).toBe('تم العثور على مريضين');
    expect(ar(3)).toBe('تم العثور على 3 مرضى');
    expect(ar(11)).toBe('تم العثور على 11 مريضًا');
    expect(translate('en', 'patients.search.found', { count: 1 })).toBe('1 patient found');
    expect(translate('en', 'patients.search.found', { count: 20 })).toBe('20 patients found');
  });
  it('W-6: the generic stale-version message does not name a record type (it is shown for branches, services, settings and appointments)', () => {
    expect(translate('en', 'error.STALE_VERSION')).not.toMatch(/appointment/i);
    expect(translate('ar', 'error.STALE_VERSION')).not.toContain('الموعد');
  });
  it('direction', () => {
    expect(direction('ar')).toBe('rtl');
    expect(direction('en')).toBe('ltr');
  });
  it('ICU interpolation', () => {
    expect(translate('en', 'home.welcome', { name: 'X' })).toBe('Welcome to X');
    expect(translate('ar', 'home.welcome', { name: 'X' })).toContain('X');
  });
  it('money uses minor units and currency digits', () => {
    expect(formatMoney(150050, 'EGP', 'en', 'EG')).toMatch(/1,500\.50/);
    expect(formatMoney(150050, 'SAR', 'en', 'SA')).toMatch(/1,500\.50/);
  });
  it('dates render in tenant timezone from UTC', () => {
    // 2026-03-01T21:30Z is 00:30 next day in Riyadh (UTC+3) and 23:30 in Cairo (UTC+2, no DST in March).
    expect(formatDateTime('2026-03-01T21:30:00Z', 'en', 'SA', 'Asia/Riyadh')).toMatch(/Mar 2, 2026/);
    expect(formatDateTime('2026-03-01T21:30:00Z', 'en', 'EG', 'Africa/Cairo')).toMatch(/Mar 1, 2026/);
  });
});

describe('numeric placeholders are locale-formatted', () => {
  it('Arabic uses the locale digits for counts', () => {
    expect(translate('ar', 'services.cancellation', { hours: 24 }, 'EG')).toContain('٢٤');
    expect(translate('ar', 'services.cancellation', { hours: 24 }, 'SA')).toContain('٢٤');
    expect(translate('en', 'services.cancellation', { hours: 24 })).toContain('24');
  });
});
