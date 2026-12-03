import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { loadEnv } from './config/env.js';
import { createApp } from './create-app.js';
import { DOMAIN_MODULES } from './domains/index.js';

/** Boots every domain module with dummy config (no DB connection is made at boot) to prove DI wiring resolves. */
describe('application wiring', () => {
  it('resolves all domain modules and registers their routes', async () => {
    const env = loadEnv({
      DATABASE_URL: 'postgres://hl_app:x@127.0.0.1:1/none',
      AUTH_ISSUER: 'http://127.0.0.1:1',
      AUTH_CLIENT_ID: 'x',
      AUTH_CLIENT_SECRET: 'x'.repeat(20),
      SESSION_SECRET: 'y'.repeat(40),
    } as NodeJS.ProcessEnv);
    const app = await createApp(env);
    await app.init();
    const stack = (app.getHttpAdapter().getInstance() as { router: { stack: { route?: { path: string } }[] } }).router.stack;
    const paths = stack.filter((l) => l.route).map((l) => l.route!.path);
    expect(DOMAIN_MODULES.length).toBe(14); // + release (D-24)
    for (const p of ['/api/v1/health', '/api/v1/me', '/api/v1/patients/me', '/api/v1/appointments', '/api/v1/admin/tenant', '/api/v1/admin/metrics', '/api/v1/provider/schedule', '/api/v1/provider/appointments/:id/encounter', '/api/v1/appointments/:id/encounter', '/api/v1/admin/release', '/api/v1/admin/release/accept']) {
      expect(paths).toContain(p);
    }
    await app.close();
  });
});
