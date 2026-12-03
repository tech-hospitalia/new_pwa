/**
 * ADR-0014 §11 (E-14): error text can carry input values (a PostgreSQL error quotes the offending row, a driver error the query
 * parameters), so the logger never writes an error's free-text message — only its class name and its code.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorFields, log } from './log.js';

afterEach(() => vi.restoreAllMocks());

function captured(fn: () => void): string {
  let out = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((s) => ((out += String(s)), true));
  vi.spyOn(process.stdout, 'write').mockImplementation((s) => ((out += String(s)), true));
  fn();
  return out;
}

describe('E-14 log hygiene', () => {
  it('drops a free-text message field', () => {
    const out = captured(() => log('error', 'x', { message: 'Key (family_name)=(Synthetic-Name) already exists' }));
    expect(out).not.toContain('Synthetic-Name');
    expect(JSON.parse(out)).toMatchObject({ level: 'error', event: 'x' });
  });

  it('errorFields keeps the error class and the PostgreSQL code, never the message', () => {
    const pgErr = Object.assign(new Error('duplicate key value violates unique constraint: Key (email)=(a@b.example)'), { code: '23505' });
    expect(errorFields(pgErr)).toEqual({ name: 'Error', code: '23505' });
    const out = captured(() => log('error', 'outbox_worker_error', errorFields(pgErr)));
    expect(out).not.toContain('a@b.example');
    expect(JSON.parse(out)).toMatchObject({ name: 'Error', code: '23505' });
  });

  it('errorFields tolerates non-errors and codes that are not short identifiers', () => {
    expect(errorFields('boom')).toEqual({ name: 'string' });
    expect(errorFields(Object.assign(new TypeError('x'), { code: 'value with spaces=(secret)' }))).toEqual({ name: 'TypeError' });
  });

  it('no API source logs an error message', () => {
    const root = new URL('../', import.meta.url).pathname;
    const files = (d: string): string[] =>
      readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : f.endsWith('.ts') && !f.endsWith('.test.ts') ? [join(d, f)] : []));
    const bad = files(root).filter((f) => /\blog\([^;]*\bmessage\s*:/s.test(readFileSync(f, 'utf8'))).map((f) => f.slice(root.length));
    expect(bad).toEqual([]);
  });
});
