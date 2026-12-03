import { describe, expect, it } from 'vitest';
import { money } from '@hl/i18n';
import { priceView } from './price.js';

const fmt = { country: 'SA', timezone: 'Asia/Riyadh', currency: 'SAR' };

describe('priceView', () => {
  it('total includes tax and the tax line is shown only when tax applies', () => {
    expect(priceView({ priceMinor: 20000, taxMinor: 3000, currency: 'SAR' }, 'en', fmt)).toEqual({
      total: money(23000, 'SAR', 'en', fmt),
      tax: money(3000, 'SAR', 'en', fmt),
    });
    expect(priceView({ priceMinor: 20000, taxMinor: 0, currency: 'SAR' }, 'ar', fmt)).toEqual({ total: money(20000, 'SAR', 'ar', fmt), tax: null });
  });
});
