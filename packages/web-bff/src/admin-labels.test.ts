/**
 * ADR-0020 §2 (W-6): administrators see words, not codes. Every role, font and credential status has an Arabic and English label,
 * contrast pairs are named with the colour labels, and a failed save shows the translated error rather than "(STALE_VERSION)".
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLES } from '@hl/domain';
import { createTranslator, LOCALES, type MessageKey } from '@hl/i18n';
import { FONT_STACKS } from '@hl/tenant-config';

const CREDENTIAL_STATUSES = ['pending', 'verified', 'rejected'] as const; // app.credential_status (0002)

describe('W-6 admin labels', () => {
  it.each(LOCALES)('%s: every role, font and credential status has a label', (locale) => {
    const t = createTranslator(locale);
    const missing = [
      ...ROLES.map((r) => `role.${r}`),
      ...Object.keys(FONT_STACKS).map((f) => `admin.config.fontName.${f}`),
      ...CREDENTIAL_STATUSES.map((s) => `admin.providers.credStatus.${s}`),
      'admin.config.pair',
    ].filter((k) => t(k as MessageKey, { fg: 'f', bg: 'b' }) === k);
    expect(missing).toEqual([]);
  });

  it('admin pages render no raw codes', () => {
    const root = new URL('../../../apps/admin-web/src/', import.meta.url).pathname;
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith('.tsx') ? [join(d, f)] : []));
    const patterns: [string, RegExp][] = [
      ['roles joined raw', /roles\.join\(/],
      ['credential status raw', /(?<!\$)\{c\.status\}/],
      ['font key as option text', />\s*\{x\}\s*</],
      ['contrast pair id', /pair:\s*c\.pair\b/],
      ['raw role in grant/revoke', /\{\s*role\s*\}\s*\)\}/],
      ['error code in message', /'admin\.failed'/],
    ];
    const bad = files(root).flatMap((f) => {
      const s = readFileSync(f, 'utf8');
      return patterns.filter(([, re]) => re.test(s)).map(([name]) => `${f.slice(root.length)}: ${name}`);
    });
    expect(bad).toEqual([]);
  });
});
