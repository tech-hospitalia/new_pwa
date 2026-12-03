/**
 * QA-15: `<Alert tone="error">` already has role="alert". Wrapping it in another role="alert" element creates nested live regions,
 * and some screen readers then announce the error twice. This scan keeps every app and package free of that pattern.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
// Any live region (role="…", role={…} or aria-live) wrapping an Alert. W-5: the first version matched only the literal role="alert".
// Only an error Alert is itself role="alert"; a success/info Alert inside an always-present status region is the intended pattern.
const NESTED = /(role=("[^"]*"|\{[^}]*\})|aria-live=)[^>]*>\s*(\{[^}]*\?\s*)?<Alert\s+tone=("error"|\{[^}]*error[^}]*\})/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === 'dist' || name === '.next') return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.tsx') ? [p] : [];
  });
}

describe('error alerts', () => {
  it('are never wrapped in a second role="alert" region (QA-15)', () => {
    const offenders = ['apps', 'packages'].flatMap((d) => sources(join(ROOT, d))).filter((f) => NESTED.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => f.slice(ROOT.length))).toEqual([]);
  });

  it('the scan recognises the nested pattern', () => {
    expect(NESTED.test('<div role="alert">\n  <Alert tone="error">{error}</Alert>\n</div>')).toBe(true);
    expect(NESTED.test('<div role="alert" className="x">\n  <Alert tone="error">{e}</Alert>')).toBe(true);
    expect(NESTED.test('<div role="status" data-testid="x">\n  {msg ? <Alert tone={msg.ok ? \'success\' : \'error\'}>{m}</Alert> : null}')).toBe(true);
    expect(NESTED.test('<div role={msg.ok ? \'status\' : \'alert\'} className="w-full">\n  <Alert tone="error">{m}</Alert>')).toBe(true);
    expect(NESTED.test('{error ? <Alert tone="error">{error}</Alert> : null}')).toBe(false);
    expect(NESTED.test('<div role="status">{msg?.ok ? <Alert tone="success">{m}</Alert> : null}</div>')).toBe(false);
  });
});
