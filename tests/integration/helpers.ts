import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { createSession } from '../../apps/api/src/domains/identity/index.js';
import { loadEnv } from '../../apps/api/src/config/env.js';
import { createApp, type AppOptions } from '../../apps/api/src/create-app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { testEnv } from './env.js';

export interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: any;
}

/** Boots the real Nest app on a random port against hl_test (runtime role) plus a migrator client for assertions. */
/** `dnsTxt` replaces DNS TXT lookups (domain verification) so tests never touch real DNS. */
/** `env` overrides settings, e.g. to run behind a trusted, signing BFF (R-14/R-27). */
export async function startStack(opts: { dnsTxt?: (name: string) => Promise<string[][]>; env?: Record<string, string>; oidc?: AppOptions['oidc'] } = {}) {
  const { appUrl, migratorUrl, workerUrl } = testEnv();
  const env = loadEnv({ ...process.env, NODE_ENV: 'test', DATABASE_URL: appUrl, TRUSTED_PROXY_IPS: '', COOKIE_INSECURE_DEV: 'true', ...opts.env });
  const db = new Database(appUrl);
  // Outbox worker identity (hl_worker), as in production (R-20).
  const workerDb = new Database(workerUrl, 2);
  const app: INestApplication = await createApp(env, db, { ...(opts.dnsTxt ? { dnsTxt: opts.dnsTxt } : {}), ...(opts.oidc ? { oidc: opts.oidc } : {}) });
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  const admin = new pg.Client({ connectionString: migratorUrl });
  await admin.connect();

  function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Res> {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request(
        { host: '127.0.0.1', port, method, path, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...headers } },
        (res) => {
          let buf = '';
          res.on('data', (c) => (buf += c));
          res.on('end', () => {
            let body: Res['body'] = null;
            if (buf && String(res.headers['content-type'] ?? '').includes('json')) body = JSON.parse(buf);
            else if (buf && res.statusCode! < 300) body = JSON.parse(buf);
            resolve({ status: res.statusCode!, headers: res.headers, body });
          });
        },
      );
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  /** Real session row + CSRF token for a user on a tenant host. */
  async function as(tenantId: string, userId: string, host: string) {
    const surface = host.startsWith('admin.') ? 'admin' : host.startsWith('provider.') ? 'provider' : 'patient';
    const s = await db.withTenant({ tenantId }, (tx) => createSession(tx, tenantId, userId, env.SESSION_SECRET, surface));
    const h = { host, cookie: `hl_sid=${s.token}`, 'x-csrf-token': s.csrf };
    return {
      ...s,
      headers: h,
      get: (path: string) => call('GET', path, h),
      post: (path: string, body?: unknown, extra: Record<string, string> = {}) => call('POST', path, { ...h, ...extra }, body ?? {}),
      put: (path: string, body?: unknown) => call('PUT', path, h, body ?? {}),
      patch: (path: string, body?: unknown) => call('PATCH', path, h, body ?? {}),
    };
  }

  async function stop() {
    await app.close();
    await db.close();
    await workerDb.close();
    await admin.end();
  }
  return { app, db, workerDb, admin, env, call, as, stop };
}

export const idemKey = () => `it-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

/**
 * Free slots of one clinician that also do not overlap the patient's own active bookings (any clinician). Availability is
 * per clinician; the patient-overlap exclusion constraint would otherwise reject a slot booked by an earlier test file.
 */
export async function patientFreeSlots(
  S: { call: (m: string, p: string, h?: Record<string, string>) => Promise<Res>; admin: pg.Client },
  o: { host: string; patientId: string; serviceId: string; providerId: string; minLeadHours?: number },
): Promise<{ providerId: string; startsAt: string; endsAt: string }[]> {
  const from = new Date().toISOString().slice(0, 10);
  const r = await S.call('GET', `/api/v1/services/${o.serviceId}/availability?from=${from}&days=7&providerId=${o.providerId}`, { host: o.host });
  const busy = (
    await S.admin.query<{ s: Date; e: Date }>(
      `SELECT starts_at AS s, ends_at AS e FROM app.bookings WHERE patient_id = $1
       AND status IN ('slot_held','payment_pending','confirmed','checked_in','in_progress','service_delivered','completed')`,
      [o.patientId],
    )
  ).rows;
  const lead = Date.now() + (o.minLeadHours ?? 0) * 3_600_000;
  return (r.body.items as { providerId: string; startsAt: string; endsAt: string }[]).filter((x) => {
    const s = new Date(x.startsAt).getTime();
    const e = new Date(x.endsAt).getTime();
    return s > lead && !busy.some((b) => s < b.e.getTime() && b.s.getTime() < e);
  });
}

/**
 * QA-22: process the outbox until a batch claims nothing, as the real worker does over time. One batch takes only the oldest events, so a
 * test that expects its own event to be handled must not assume it is in the first batch (other tests leave older pending events).
 */
export async function drainOutbox(db: Database, maxBatches = 50): Promise<void> {
  const { processOutboxOnce } = await import('../../apps/api/src/domains/notifications/index.js');
  for (let i = 0; i < maxBatches; i++) {
    const r = await processOutboxOnce(db);
    if (r.processed + r.failed === 0) return;
  }
  throw new Error('outbox did not drain');
}
