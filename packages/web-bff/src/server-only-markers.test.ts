/**
 * W-11 (ADR-0018): any BFF module that holds the BFF→API signing secret or signs requests must import 'server-only', so a client
 * component importing it fails the build instead of shipping the signing code (today only node:crypto happened to stop that).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const DIR = new URL('./', import.meta.url).pathname;

describe('server-only markers', () => {
  it('every module that signs or holds INTERNAL_PROXY_SECRET imports server-only', () => {
    const unmarked = readdirSync(DIR)
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts'))
      .filter((f) => /createHmac|INTERNAL_PROXY_SECRET/.test(readFileSync(DIR + f, 'utf8')))
      .filter((f) => !/^import 'server-only';/m.test(readFileSync(DIR + f, 'utf8')));
    expect(unmarked).toEqual([]);
  });
});
