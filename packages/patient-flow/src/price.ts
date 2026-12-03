import { money, type Locale, type TenantFmt } from '@hl/i18n';

/** Price shown to the patient: total including tax, plus the tax line only when tax applies (minor units in). */
export function priceView(p: { priceMinor: number; taxMinor: number; currency: string }, locale: Locale, fmt: TenantFmt): { total: string; tax: string | null } {
  return {
    total: money(p.priceMinor + p.taxMinor, p.currency, locale, fmt),
    tax: p.taxMinor > 0 ? money(p.taxMinor, p.currency, locale, fmt) : null,
  };
}
