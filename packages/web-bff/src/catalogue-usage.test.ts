/**
 * ADR-0020 §3 (W-13): every user-facing string comes from the @hl/i18n catalogue, whose test checks Arabic/English completeness and
 * placeholders. A component that keeps its own `{ en: {...}, ar: {...} }` copy escapes that check.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../apps/', import.meta.url).pathname;
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (['node_modules', '.next', 'dist'].includes(f)) return [];
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });

describe('copy lives in the catalogue', () => {
  it('no app file defines a private { en: {…}, ar: {…} } copy object', () => {
    const bad = files(ROOT)
      .filter((f) => /\ben\s*:\s*\{[^}]*\}\s*,\s*ar\s*:\s*\{|\bar\s*:\s*\{[^}]*\}\s*,\s*en\s*:\s*\{/s.test(readFileSync(f, 'utf8')))
      .map((f) => f.slice(ROOT.length));
    expect(bad).toEqual([]);
  });
});
