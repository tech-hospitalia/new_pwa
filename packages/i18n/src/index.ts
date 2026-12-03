import { IntlMessageFormat } from 'intl-messageformat';
import { ar, en, type MessageKey } from './messages.js';

export type { MessageKey } from './messages.js';
export const LOCALES = ['ar', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

const catalogues: Record<Locale, Record<MessageKey, string>> = { ar, en };

export function isLocale(v: unknown): v is Locale {
  return v === 'ar' || v === 'en';
}

export function direction(locale: Locale): 'rtl' | 'ltr' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

/** BCP 47 tag used for Intl formatting. Latin digits for Arabic are a product decision pending review; default keeps locale digits. */
export function intlTag(locale: Locale, country: string): string {
  return `${locale}-${country}`;
}

/** `country` makes numbers in messages match money/date formatting (e.g. ar-EG digits); omit for neutral contexts. */
export function translate(locale: Locale, key: MessageKey, values?: Record<string, string | number>, country?: string): string {
  const pattern = catalogues[locale][key];
  // Unknown keys (e.g. an error code without copy yet) return the key itself: callers test `t(key) !== key` to fall back
  // to generic copy. Throwing here aborted error handlers and left users without any message (DEF-I18N-01).
  if (typeof pattern !== 'string') return key;
  return String(new IntlMessageFormat(pattern, country ? intlTag(locale, country) : locale).format(values));
}

export function createTranslator(locale: Locale, country?: string) {
  return (key: MessageKey, values?: Record<string, string | number>) => translate(locale, key, values, country);
}

/** Money is stored in minor units. */
export function formatMoney(minor: number, currency: string, locale: Locale, country: string): string {
  const fmt = new Intl.NumberFormat(intlTag(locale, country), { style: 'currency', currency });
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  return fmt.format(minor / 10 ** digits);
}

/** Timestamps are stored in UTC and rendered in the tenant timezone. */
export function formatDateTime(isoUtc: string, locale: Locale, country: string, timeZone: string): string {
  return new Intl.DateTimeFormat(intlTag(locale, country), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(isoUtc));
}

export function formatDate(isoUtc: string, locale: Locale, country: string, timeZone: string): string {
  return new Intl.DateTimeFormat(intlTag(locale, country), { dateStyle: 'long', timeZone }).format(new Date(isoUtc));
}

export const catalogueKeys = { ar: Object.keys(ar), en: Object.keys(en) };

// ---- Tenant-aware display helpers (shared by all web apps; previously copied into each app) ----

export interface TenantFmt {
  country: string;
  timezone: string;
  currency: string;
}

export const money = (minor: number, currency: string, locale: Locale, t: TenantFmt) => formatMoney(minor, currency, locale, t.country);

/** All instants are UTC from the API and shown in the tenant timezone. */
export function dateTime(iso: string, locale: Locale, t: TenantFmt) {
  return new Intl.DateTimeFormat(intlTag(locale, t.country), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: t.timezone,
  }).format(new Date(iso));
}
export function timeOnly(iso: string, locale: Locale, t: TenantFmt) {
  return new Intl.DateTimeFormat(intlTag(locale, t.country), { hour: 'numeric', minute: '2-digit', timeZone: t.timezone }).format(new Date(iso));
}
export function dayKey(iso: string, t: TenantFmt) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: t.timezone }).format(new Date(iso));
}
export function dayLabel(key: string, locale: Locale, t: TenantFmt) {
  return new Intl.DateTimeFormat(intlTag(locale, t.country), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    new Date(`${key}T12:00:00Z`),
  );
}
/** Today's date in the tenant timezone (YYYY-MM-DD) for availability queries. */
export function todayIn(t: TenantFmt) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: t.timezone }).format(new Date());
}
