import { describe, expect, it } from 'vitest';
import { fromPg } from '../http/errors.js';
import { retryOnDeadlock } from './retry.js';

const deadlock = () => Object.assign(new Error('deadlock detected'), { code: '40P01' });

describe('retryOnDeadlock (concurrent bookings on one slot, PostgreSQL 40P01)', () => {
  it('retries a transaction that was chosen as the deadlock victim, once, and returns the retried result', async () => {
    let calls = 0;
    const r = await retryOnDeadlock(async () => {
      calls++;
      if (calls === 1) throw deadlock();
      return 'second attempt';
    });
    expect([r, calls]).toEqual(['second attempt', 2]);
  });

  it('does not retry other errors, and gives up after the retry', async () => {
    let calls = 0;
    await expect(retryOnDeadlock(async () => (calls++, Promise.reject(Object.assign(new Error('x'), { code: '23P01' }))))).rejects.toMatchObject({ code: '23P01' });
    expect(calls).toBe(1);
    calls = 0;
    await expect(retryOnDeadlock(async () => (calls++, Promise.reject(deadlock())))).rejects.toMatchObject({ code: '40P01' });
    expect(calls).toBe(2);
  });

  it('an unretried deadlock or serialization failure maps to CONFLICT (409), never an internal error', () => {
    expect(fromPg(deadlock())?.code).toBe('CONFLICT');
    expect(fromPg(Object.assign(new Error('x'), { code: '40001' }))?.code).toBe('CONFLICT');
  });
});
