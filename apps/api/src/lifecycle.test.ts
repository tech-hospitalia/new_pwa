import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { stopOnSignals } from './lifecycle.js';

describe('stopOnSignals (E-13)', () => {
  it('stops background loops once on SIGTERM or SIGINT', () => {
    const proc = new EventEmitter();
    let stopped = 0;
    stopOnSignals([() => stopped++, () => stopped++], proc);
    proc.emit('SIGTERM');
    proc.emit('SIGINT');
    expect(stopped).toBe(2);
  });
});
