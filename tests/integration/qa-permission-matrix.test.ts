/**
 * QA — intended-role permission matrix (CLAUDE.md §4). Ordinary requests by each synthetic identity on each surface host,
 * asserting the exact status the role model intends: 200 allowed, 401 not signed in, 403 signed in without the permission,
 * 404 for resources outside the caller's tenant/assignment or routes not exposed on that surface (non-enumerating).
 * No payload tampering, no bypass attempts: this documents expected behaviour, it is not a security test.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
let ownBooking = '';
let otherClinicianBooking = '';
const today = () => new Date().toISOString().slice(0, 10);

async function insertBooking(providerId: string, status: string) {
  const r = await S.admin.query<{ id: string }>(
    `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency, cancellation_hours, created_by)
     VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '30 minutes', $6::app.booking_status, 0, 0, 'EGP', 24, $7) RETURNING id`,
    [A.id, SEED.patients.patientA.id, providerId, SEED.services.aConsult, new Date(Date.UTC(2033, 0, 1) + Math.floor(Math.random() * 1e6) * 60_000), status, SEED.users.patientA.id],
  );
  return r.rows[0]!.id;
}

beforeAll(async () => {
  S = await startStack();
  ownBooking = await insertBooking(SEED.providers.aDoctor, 'checked_in');
  otherClinicianBooking = await insertBooking(SEED.providers.aSecond, 'checked_in');
});
afterAll(async () => {
  await S.stop();
});

type Actor = 'anonymous' | 'patientA' | 'patientA2' | 'clinicianA' | 'adminA' | 'patientB' | 'adminB';
const USERS: Record<Exclude<Actor, 'anonymous'>, { tenant: string; user: string }> = {
  patientA: { tenant: A.id, user: SEED.users.patientA.id },
  patientA2: { tenant: A.id, user: SEED.users.patientA2.id },
  clinicianA: { tenant: A.id, user: SEED.users.providerA.id },
  adminA: { tenant: A.id, user: SEED.users.adminA.id },
  patientB: { tenant: B.id, user: SEED.users.patientB.id },
  adminB: { tenant: B.id, user: SEED.users.adminB.id },
};

interface Row {
  actor: Actor;
  host: string;
  path: () => string;
  expected: number;
  why: string;
}

const ROWS: Row[] = [
  // Patient surface
  { actor: 'anonymous', host: A.host, path: () => '/api/v1/services', expected: 200, why: 'public catalog' },
  { actor: 'anonymous', host: A.host, path: () => '/api/v1/me', expected: 401, why: 'sign-in required' },
  { actor: 'anonymous', host: A.host, path: () => '/api/v1/appointments', expected: 401, why: 'sign-in required' },
  { actor: 'patientA', host: A.host, path: () => '/api/v1/appointments', expected: 200, why: 'own bookings' },
  { actor: 'patientA', host: A.host, path: () => `/api/v1/appointments/${ownBooking}`, expected: 200, why: 'own booking' },
  { actor: 'patientA2', host: A.host, path: () => `/api/v1/appointments/${ownBooking}`, expected: 404, why: "another patient's booking" },
  { actor: 'patientB', host: B.host, path: () => `/api/v1/appointments/${ownBooking}`, expected: 404, why: "another tenant's booking" },
  { actor: 'patientA', host: A.host, path: () => '/api/v1/admin/config', expected: 404, why: 'admin routes not exposed on patient host' },
  { actor: 'patientA', host: A.host, path: () => '/api/v1/provider/schedule', expected: 404, why: 'provider routes not exposed on patient host' },
  { actor: 'clinicianA', host: A.host, path: () => '/api/v1/appointments', expected: 403, why: 'clinician is not a patient' },
  { actor: 'adminA', host: A.host, path: () => '/api/v1/notifications/preferences', expected: 403, why: 'admin is not a patient' },
  // Provider surface
  { actor: 'clinicianA', host: A.providerHost, path: () => `/api/v1/provider/schedule?from=${today()}&days=1`, expected: 200, why: 'own schedule' },
  { actor: 'clinicianA', host: A.providerHost, path: () => `/api/v1/provider/appointments/${ownBooking}/encounter`, expected: 200, why: 'assigned visit' },
  { actor: 'clinicianA', host: A.providerHost, path: () => `/api/v1/provider/appointments/${otherClinicianBooking}/encounter`, expected: 404, why: "another clinician's visit" },
  { actor: 'patientA', host: A.providerHost, path: () => `/api/v1/provider/schedule?from=${today()}&days=1`, expected: 403, why: 'patient has no clinician role' },
  { actor: 'adminA', host: A.providerHost, path: () => `/api/v1/provider/appointments/${ownBooking}/encounter`, expected: 403, why: 'admin has no clinical access' },
  { actor: 'anonymous', host: A.providerHost, path: () => `/api/v1/provider/schedule?from=${today()}&days=1`, expected: 401, why: 'sign-in required' },
  // Admin surface
  { actor: 'adminA', host: A.adminHost, path: () => '/api/v1/admin/config', expected: 200, why: 'tenant configuration' },
  { actor: 'adminA', host: A.adminHost, path: () => '/api/v1/admin/members', expected: 200, why: 'members' },
  { actor: 'adminA', host: A.adminHost, path: () => '/api/v1/admin/privacy-requests', expected: 200, why: 'privacy requests' },
  { actor: 'clinicianA', host: A.adminHost, path: () => '/api/v1/admin/config', expected: 403, why: 'clinician is not an admin' },
  { actor: 'patientA', host: A.adminHost, path: () => '/api/v1/admin/bookings', expected: 403, why: 'patient is not an admin' },
  { actor: 'anonymous', host: A.adminHost, path: () => '/api/v1/admin/config', expected: 401, why: 'sign-in required' },
  { actor: 'adminB', host: B.adminHost, path: () => '/api/v1/admin/domains', expected: 200, why: "own tenant's domains" },
  { actor: 'adminA', host: A.adminHost, path: () => '/api/v1/appointments', expected: 404, why: 'patient routes not exposed on admin host' },
];

describe('QA intended-role permission matrix', () => {
  it.each(ROWS.map((r) => [`${r.actor} ${r.host} ${r.path()} → ${r.expected} (${r.why})`, r] as const))('%s', async (_name, row) => {
    const path = row.path();
    const res =
      row.actor === 'anonymous'
        ? await S.call('GET', path, { host: row.host })
        : await (await S.as(USERS[row.actor].tenant, USERS[row.actor].user, row.host)).get(path);
    expect(res.status).toBe(row.expected);
    if (res.status >= 400) expect(Object.keys(res.body)).toEqual(['error']);
  });

  it('tenant B admin sees none of tenant A domains', async () => {
    const r = await (await S.as(B.id, SEED.users.adminB.id, B.adminHost)).get('/api/v1/admin/domains');
    expect(JSON.stringify(r.body)).not.toContain('hospitalia.localhost');
  });
});
