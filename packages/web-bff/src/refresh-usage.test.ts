/**
 * W-3/W-12 (ADR-0019 §4): after a write, the page refresh that brings the new version must run as a transition whose pending state
 * keeps the form's controls unavailable; otherwise they are offered again with the old version (QA-11, QA-16, QA-18). A bare
 * `router.refresh()` in an app component reintroduces that race, so every call must sit inside a transition
 * (`startRefresh(() => router.refresh())`) or go through `useServerAction()`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../apps/', import.meta.url).pathname;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f === '.next') return [];
    return statSync(p).isDirectory() ? sources(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });
}

describe('refresh after a write', () => {
  it('no app component calls router.refresh() outside a transition', () => {
    const bare = sources(ROOT).flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${f.slice(ROOT.length)}:${i + 1}` }))
        .filter(({ line }) => /router\.refresh\(\)/.test(line) && !/start\w*\(\s*\(\)\s*=>\s*router\.refresh\(\)\s*\)/.test(line))
        .map(({ at }) => at),
    );
    expect(bare).toEqual([]);
  });
});
