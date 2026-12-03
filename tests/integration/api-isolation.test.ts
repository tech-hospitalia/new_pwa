/**
 * AT01, AT02, AT11 (fail-closed), AT15 (session part), CSRF, telemedicine fail-closed — HTTP layer against real PostgreSQL.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSession } from '../../apps/api/src/domains/identity/index.js';
import { loadEnv } from '../../apps/api/src/config/env.js';
import { createApp } from '../../apps/api/src/create-app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { SEED } from '../../apps/api/src/db/seed.js';
import { testEnv } from './env.js';

const { appUrl, migratorUrl } = testEnv();
const HOST_A = SEED.tenantA.host;
const HOST_B = SEED.tenantB.host;

let app: INestApplication;
let db: Database;
let admin: pg.Client;
let port: number;
const env = loadEnv({ ...process.env, NODE_ENV: 'test', DATABASE_URL: appUrl, TRUSTED_PROXY_IPS: '', COOKIE_INSECURE_DEV: 'true' });

interface Res {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: any;
}

function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<Res> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      { host: '127.0.0.1', port, method, path, headers: { ...(data ? { 'content-type': 'application/json' } : {}), ...headers } },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: buf ? JSON.parse(buf) : null }));
      },
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function sessionFor(tenantId: string, userId: string, surface: 'patient' | 'provider' | 'admin' = 'patient') {
  return db.withTenant({ tenantId }, (tx) => createSession(tx, tenantId, userId, env.SESSION_SECRET, surface));
}

const cookie = (token: string) => `hl_sid=${token}`;

beforeAll(async () => {
  db = new Database(appUrl);
  app = await createApp(env, db);
  await app.listen(0, '127.0.0.1');
  port = (app.getHttpServer().address() as AddressInfo).port;
  admin = new pg.Client({ connectionString: migratorUrl });
  await admin.connect();
});
afterAll(async () => {
  await app.close();
  await db.close();
  await admin.end();
});

describe('AT01 tenant resolution and branding', () => {
  it('each verified domain returns only its own branding and public config', async () => {
    const a = await call('GET', '/api/v1/tenants/current', { host: HOST_A });
    const b = await call('GET', '/api/v1/tenants/current', { host: `${HOST_B}:3000` });
    expect(a.status).toBe(200);
    expect(a.body.tenant.slug).toBe('hospitalia');
    expect(a.body.tenant.branding.colors.primary).toBe('#8A0F8E');
    expect(a.body.tenant.currency).toBe('EGP');
    expect(b.body.tenant.slug).toBe('saudi-demo');
    expect(b.body.tenant.timezone).toBe('Asia/Riyadh');
    expect(JSON.stringify(a.body)).not.toMatch(/secretRefs|private_config|saudi-demo/);
    expect(JSON.stringify(b.body)).not.toMatch(/secretRefs|Hospitalia/);
  });

  it('unknown and unverified domains are rejected with a generic error and audited', async () => {
    for (const host of ['unknown.localhost', SEED.tenantA.pendingHost, 'hospitalia.localhost.evil.test']) {
      const r = await call('GET', '/api/v1/tenants/current', { host });
      expect([host, r.status, r.body.error.code]).toEqual([host, 404, 'NOT_FOUND']);
      const audit = await admin.query(`SELECT result, purpose FROM app.audit_events WHERE correlation_id = $1`, [r.body.error.correlationId]);
      expect(audit.rows).toEqual([{ result: 'denied', purpose: 'unknown_host' }]);
    }
  });

  it('forwarded headers from an untrusted peer are rejected, not silently used', async () => {
    const r = await call('GET', '/api/v1/tenants/current', { host: HOST_A, 'x-forwarded-host': HOST_B });
    expect(r.status).toBe(400);
  });

  it('suspended tenant is unavailable without deleting records', async () => {
    await admin.query(`UPDATE app.tenants SET status = 'suspended' WHERE id = $1`, [SEED.tenantB.id]);
    try {
      const r = await call('GET', '/api/v1/tenants/current', { host: HOST_B });
      expect([r.status, r.body.error.code]).toEqual([503, 'TENANT_UNAVAILABLE']);
      const still = await admin.query(`SELECT count(*)::int n FROM app.patients WHERE tenant_id = $1`, [SEED.tenantB.id]);
      expect(still.rows[0].n).toBeGreaterThan(0);
    } finally {
      await admin.query(`UPDATE app.tenants SET status = 'active' WHERE id = $1`, [SEED.tenantB.id]);
    }
  });

  it('sensitive responses are no-store and carry security headers', async () => {
    const r = await call('GET', '/api/v1/tenants/current', { host: HOST_A });
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });
});

describe('AT02 cross-tenant and role isolation over HTTP', () => {
  it('a session minted on tenant A is worthless on tenant B', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.patientA.id);
    const onA = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    expect(onA.status).toBe(200);
    expect(onA.body.patient.id).toBe(SEED.patients.patientA.id);
    expect(onA.body.user.roles).toEqual(['patient']);
    const onB = await call('GET', '/api/v1/me', { host: HOST_B, cookie: cookie(s.token) });
    expect([onB.status, onB.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
  });

  it('/me never returns another tenant’s patient for the same user', async () => {
    // patientB has a membership only in tenant B; give them a session on B and confirm they only see B data.
    const s = await sessionFor(SEED.tenantB.id, SEED.users.patientB.id);
    const r = await call('GET', '/api/v1/me', { host: HOST_B, cookie: cookie(s.token) });
    expect(r.body.patient.id).toBe(SEED.patients.patientB.id);
  });

  it('admin API does not exist on the patient surface', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.adminA.id);
    const r = await call('GET', '/api/v1/admin/tenant', { host: HOST_A, cookie: cookie(s.token) });
    expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
  });

  it('patient is denied tenant admin endpoint and the denial is audited', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.patientA.id, 'admin');
    const r = await call('GET', '/api/v1/admin/tenant', { host: SEED.tenantA.adminHost, cookie: cookie(s.token) });
    expect([r.status, r.body.error.code]).toEqual([403, 'FORBIDDEN']);
    const audit = await admin.query(`SELECT tenant_id, actor_user_id, action, result FROM app.audit_events WHERE correlation_id = $1`, [
      r.body.error.correlationId,
    ]);
    expect(audit.rows).toEqual([{ tenant_id: SEED.tenantA.id, actor_user_id: SEED.users.patientA.id, action: 'tenant.configure', result: 'denied' }]);
  });

  it('tenant admin sees only their own tenant’s domains and has no patient clinical data', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.adminA.id, 'admin');
    const r = await call('GET', '/api/v1/admin/tenant', { host: SEED.tenantA.adminHost, cookie: cookie(s.token) });
    expect(r.status).toBe(200);
    expect(r.body.slug).toBe('hospitalia');
    expect(r.body.domains.map((d: { hostname: string }) => d.hostname).sort()).toEqual(
      [SEED.tenantA.host, SEED.tenantA.providerHost, SEED.tenantA.adminHost, SEED.tenantA.pendingHost].sort(),
    );
    expect(JSON.stringify(r.body)).not.toContain(SEED.tenantB.host);
    const me = await call('GET', '/api/v1/me', { host: SEED.tenantA.adminHost, cookie: cookie(s.token) });
    expect(me.body.patient).toBeNull();
  });

  it('sessions are bound to their surface: a patient-surface session does not authenticate on the admin host', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.adminA.id, 'patient');
    const onAdmin = await call('GET', '/api/v1/me', { host: SEED.tenantA.adminHost, cookie: cookie(s.token) });
    expect(onAdmin.status).toBe(401);
    const onPatient = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    expect(onPatient.status).toBe(200);
  });

  it('tenant admin of B cannot use their session on A’s admin endpoint', async () => {
    const s = await sessionFor(SEED.tenantB.id, SEED.users.adminB.id, 'admin');
    const r = await call('GET', '/api/v1/admin/tenant', { host: SEED.tenantA.adminHost, cookie: cookie(s.token) });
    expect(r.status).toBe(401);
  });

  it('unauthenticated access is denied without revealing resource existence', async () => {
    const r = await call('GET', '/api/v1/me', { host: HOST_A });
    expect([r.status, r.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
    expect(Object.keys(r.body.error).sort()).toEqual(['code', 'correlationId']);
  });
});

describe('CSRF and state-changing requests', () => {
  it('rejects unsafe requests without a valid CSRF token or with a foreign Origin', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.providerA.id);
    const body = { givenName: 'X', familyName: 'Y', preferredLocale: 'en' };
    const none = await call('POST', '/api/v1/patients/me', { host: HOST_A, cookie: cookie(s.token) }, body);
    expect([none.status, none.body.error.code]).toEqual([403, 'CSRF_FAILED']);
    const wrong = await call('POST', '/api/v1/patients/me', { host: HOST_A, cookie: cookie(s.token), 'x-csrf-token': 'nope' }, body);
    expect(wrong.body.error.code).toBe('CSRF_FAILED');
    const me = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    const foreign = await call(
      'POST',
      '/api/v1/patients/me',
      { host: HOST_A, cookie: cookie(s.token), 'x-csrf-token': me.body.csrfToken, origin: `http://${HOST_B}` },
      body,
    );
    expect(foreign.body.error.code).toBe('CSRF_FAILED');
  });

  it('provider (no profile.update_own) is forbidden from creating a patient record even with valid CSRF', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.providerA.id);
    const me = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    const r = await call(
      'POST',
      '/api/v1/patients/me',
      { host: HOST_A, cookie: cookie(s.token), 'x-csrf-token': me.body.csrfToken, origin: `http://${HOST_A}` },
      { givenName: 'X', familyName: 'Y', preferredLocale: 'en' },
    );
    expect(r.status).toBe(403);
  });

  it('existing patient profile cannot be duplicated; invalid payloads rejected', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.patientA.id);
    const me = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    const h = { host: HOST_A, cookie: cookie(s.token), 'x-csrf-token': me.body.csrfToken };
    const dup = await call('POST', '/api/v1/patients/me', h, { givenName: 'X', familyName: 'Y', preferredLocale: 'en' });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'CONFLICT']);
    const bad = await call('POST', '/api/v1/patients/me', h, { givenName: '', familyName: 'Y', preferredLocale: 'fr', tenantId: SEED.tenantB.id });
    expect([bad.status, bad.body.error.code]).toEqual([422, 'VALIDATION_FAILED']);
  });
});

describe('AT15 sign-out (session part)', () => {
  it('logout revokes server-side, clears cookie and site data; replay fails', async () => {
    const s = await sessionFor(SEED.tenantA.id, SEED.users.patientA.id);
    const me = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    const out = await call('POST', '/api/v1/auth/logout', { host: HOST_A, cookie: cookie(s.token), 'x-csrf-token': me.body.csrfToken });
    expect(out.status).toBe(204);
    expect(out.headers['clear-site-data']).toContain('"storage"');
    expect(String(out.headers['set-cookie'])).toMatch(/hl_sid=;/);
    const replay = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    expect(replay.status).toBe(401);
  });

  it('auth callback rejects unknown/replayed state', async () => {
    const r = await call('GET', '/api/v1/auth/callback?state=forged&code=x', { host: HOST_A });
    expect([r.status, r.body.error.code]).toEqual([401, 'UNAUTHENTICATED']);
  });
});

describe('Disabled integrations fail closed', () => {
  it('telemedicine: 401 anonymous, 503 FEATURE_DISABLED authenticated; tenant flag reports off', async () => {
    const anon = await call('POST', '/api/v1/appointments/00000000-0000-4000-8000-000000000000/telemedicine/token', { host: HOST_A });
    expect(anon.status).toBe(401);
    const s = await sessionFor(SEED.tenantA.id, SEED.users.patientA.id);
    const me = await call('GET', '/api/v1/me', { host: HOST_A, cookie: cookie(s.token) });
    for (const [m, p] of [
      ['POST', 'prepare'],
      ['POST', 'token'],
      ['POST', 'admit'],
      ['POST', 'end'],
      ['GET', 'status'],
    ] as const) {
      const r = await call(m, `/api/v1/appointments/00000000-0000-4000-8000-000000000000/telemedicine/${p}`, {
        host: HOST_A,
        cookie: cookie(s.token),
        'x-csrf-token': me.body.csrfToken,
      });
      expect([p, r.status, r.body.error.code]).toEqual([p, 503, 'FEATURE_DISABLED']);
    }
    const t = await call('GET', '/api/v1/tenants/current', { host: HOST_A });
    expect(t.body.tenant.features.telemedicine).toBe(false);
  });

  it('AT11 (disabled scope): payment routes never confirm payment', async () => {
    for (const p of ['/api/v1/payments', '/api/v1/payments/return?status=success', '/api/v1/payments/webhook']) {
      const r = await call('GET', p, { host: HOST_A });
      expect([p, r.status, r.body.error.code]).toEqual([p, 503, 'FEATURE_DISABLED']);
    }
    const t = await call('GET', '/api/v1/tenants/current', { host: HOST_A });
    expect(t.body.tenant.features.payments).toBe(false);
  });
});
