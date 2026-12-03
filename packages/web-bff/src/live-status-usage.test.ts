/**
 * W-5 (ADR-0019 §6): a live region inserted together with its text is often not announced; the region must be in the page first and
 * its text change. In client components, a `role="status"` element must therefore not be rendered conditionally — use the always-present
 * `LiveStatus` from @hl/ui and change its children instead.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOTS = ['../../../apps/', '../../'].map((r) => new URL(r, import.meta.url).pathname);
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (['node_modules', '.next', 'dist'].includes(f)) return [];
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) ? [p] : [];
  });

describe('live regions in client components', () => {
  it('no status region is mounted together with its text (`cond ? <x role="status">` / `cond && <x role="status">`)', () => {
    const bad = ROOTS.flatMap(files)
      .filter((f) => /^'use client';/m.test(readFileSync(f, 'utf8')))
      .filter((f) => /(\?|&&)\s*\(?\s*<(p|div|span)\b[^>]*role="status"/.test(readFileSync(f, 'utf8')))
      .map((f) => f.replace(/^.*\/(apps|packages)\//, '$1/'));
    expect([...new Set(bad)].sort()).toEqual([]);
  });
});
