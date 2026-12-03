import { describe, expect, it } from 'vitest';
import type { Database } from '../../db/database.js';
import { HealthController } from './health.controller.js';

const db = (ok: boolean) => ({ withoutTenant: async () => (ok ? { rows: [] } : Promise.reject(new Error('connection refused'))) }) as unknown as Database;
const res = () => {
  const r = { statusCode: 200, status(c: number) { r.statusCode = c; return r; } };
  return r as unknown as import('express').Response & { statusCode: number };
};

describe('HealthController (E-13)', () => {
  it('is not ready when the database cannot be reached (503, no detail)', async () => {
    const r = res();
    expect(await new HealthController(db(false)).ready(r)).toEqual({ status: 'unavailable' });
    expect(r.statusCode).toBe(503);
  });

  it('stops being ready once shutdown starts, so the ALB drains it, but stays live', async () => {
    const h = new HealthController(db(true));
    h.beforeApplicationShutdown();
    const r = res();
    expect(await h.ready(r)).toEqual({ status: 'unavailable' });
    expect(r.statusCode).toBe(503);
    expect(h.live()).toEqual({ status: 'ok' });
  });
});
