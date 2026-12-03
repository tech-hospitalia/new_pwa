/**
 * QA — API contracts and business postconditions. Real HTTP responses from the running API (synthetic tenants A/B) are parsed
 * with the published @hl/contracts schemas (the same ones that generate docs/openapi.json), and each write is confirmed in
 * PostgreSQL (row, status, version, outbox, audit). A schema failure here is contract drift: record it, do not loosen the schema.
 */
import {
  adminConfigViewSchema,
  appointmentSchema,
  consentStateSchema,
  currentTenantResponseSchema,
  domainSchema,
  meResponseSchema,
  notificationPreferencesSchema,
  pageSchema,
  providerEncounterViewSchema,
  serviceDetailSchema,
  serviceSummarySchema,
  slotSchema,
} from '../../packages/contracts/src/index.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { idemKey, patientFreeSlots, startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
const created: { id: string; version: number }[] = [];

/** Parses and returns the body; on failure the Zod issues name the drifting field. */
interface Schema<T> {
  safeParse(v: unknown): { success: true; data: T } | { success: false; error: { issues: unknown[] } };
}
function contract<T>(schema: Schema<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new Error(`contract drift: ${JSON.stringify(r.error.issues.slice(0, 5))}`);
  return r.data;
}
/** `{ items: T[] }` responses: every item must match the item schema. */
function contractItems<T>(schema: Schema<T>, body: unknown): T[] {
  const items = (body as { items?: unknown }).items;
  if (!Array.isArray(items)) throw new Error('contract drift: items is not an array');
  return items.map((x) => contract(schema, x));
}

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  const p = await S.as(A.id, SEED.users.patientA.id, A.host);
  for (const b of created) await p.post(`/api/v1/appointments/${b.id}/cancel`, { version: b.version, reason: 'other' });
  await S.stop();
});

describe('QA contracts: public and patient endpoints', () => {
  it('tenant configuration differs per verified host; blocked integrations report false', async () => {
    const a = contract(currentTenantResponseSchema, (await S.call('GET', '/api/v1/tenants/current', { host: A.host })).body);
    const b = contract(currentTenantResponseSchema, (await S.call('GET', '/api/v1/tenants/current', { host: B.host })).body);
    expect(a.tenant.slug).toBe(A.slug);
    expect(b.tenant.slug).toBe(B.slug);
    expect(a.tenant.branding.displayName.en).not.toBe(b.tenant.branding.displayName.en);
    expect([a.tenant.currency, b.tenant.currency]).toEqual(['EGP', 'SAR']);
    for (const t of [a, b]) expect(t.tenant.features).toMatchObject({ telemedicine: false, payments: false });
    expect(JSON.stringify([a, b])).not.toMatch(/secretref:\/\//);
  });

  it('catalog, service detail and availability match their schemas', async () => {
    const list = (await S.call('GET', '/api/v1/services', { host: A.host })).body;
    const items = contractItems(serviceSummarySchema, list);
    expect(items.length).toBeGreaterThan(0);
    contract(serviceDetailSchema, (await S.call('GET', `/api/v1/services/${items[0]!.id}`, { host: A.host })).body);
    const today = new Date().toISOString().slice(0, 10);
    const slots = (await S.call('GET', `/api/v1/services/${SEED.services.aConsult}/availability?from=${today}&days=7`, { host: A.host })).body;
    contractItems(slotSchema, slots);
  });

  it('me, consents and notification preferences match their schemas; responses are no-store', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    for (const [path, schema] of [
      ['/api/v1/me', meResponseSchema],
      ['/api/v1/consents/me', consentStateSchema],
      ['/api/v1/notifications/preferences', notificationPreferencesSchema],
    ] as const) {
      const r = await p.get(path);
      expect([path, r.status, r.headers['cache-control']]).toEqual([path, 200, 'no-store']);
      contract(schema as Schema<unknown>, r.body);
    }
  });

  it('hold → confirm → cancel: each response matches appointmentSchema and the database confirms it', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const [slot] = await patientFreeSlots(S, { host: A.host, patientId: SEED.patients.patientA.id, serviceId: SEED.services.aConsult, providerId: SEED.providers.aSecond, minLeadHours: 48 });
    const hold = contract(appointmentSchema, (await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() })).body);
    expect(hold.status).toBe('slot_held');
    const db1 = (await S.admin.query('SELECT status, version, price_minor FROM app.bookings WHERE id = $1', [hold.id])).rows[0];
    expect(db1).toMatchObject({ status: 'slot_held', version: hold.version });
    expect(Number(db1.price_minor)).toBe(hold.priceMinor);

    const conf = contract(appointmentSchema, (await p.post(`/api/v1/appointments/${hold.id}/confirm`, { version: hold.version }, { 'idempotency-key': idemKey() })).body);
    expect(conf).toMatchObject({ status: 'confirmed', version: hold.version + 1 });
    const outbox = await S.admin.query(`SELECT 1 FROM app.outbox_events WHERE aggregate_id = $1 AND topic = 'booking.confirmed'`, [hold.id]);
    expect(outbox.rowCount).toBe(1);
    const audit = await S.admin.query(`SELECT 1 FROM app.audit_events WHERE resource_id = $1 AND action = 'booking.confirm' AND result = 'allowed'`, [hold.id]);
    expect(audit.rowCount).toBe(1);

    const cancel = contract(appointmentSchema, (await p.post(`/api/v1/appointments/${hold.id}/cancel`, { version: conf.version, reason: 'patient_request' })).body);
    expect(cancel.status).toBe('cancelled');
    expect((await S.admin.query('SELECT status FROM app.bookings WHERE id = $1', [hold.id])).rows[0].status).toBe('cancelled');
    const list = contract(pageSchema(appointmentSchema), (await p.get('/api/v1/appointments?scope=upcoming')).body);
    expect(list.items.find((x) => x.id === hold.id)).toBeUndefined();
  });
});

describe('QA contracts: workforce endpoints', () => {
  it('clinician encounter view and admin configuration/domains match their schemas', async () => {
    const b = await S.admin.query<{ id: string }>(
      `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency, cancellation_hours, created_by)
       VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '30 minutes', 'checked_in', 0, 0, 'EGP', 24, $6) RETURNING id`,
      [A.id, SEED.patients.patientA.id, SEED.providers.aDoctor, SEED.services.aConsult, new Date(Date.UTC(2032, 0, 1) + Math.floor(Math.random() * 1e6) * 60_000), SEED.users.patientA.id],
    );
    const dr = await S.as(A.id, SEED.users.providerA.id, A.providerHost);
    contract(providerEncounterViewSchema, (await dr.get(`/api/v1/provider/appointments/${b.rows[0]!.id}/encounter`)).body);
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    contract(adminConfigViewSchema, (await admin.get('/api/v1/admin/config')).body);
    contractItems(domainSchema, (await admin.get('/api/v1/admin/domains')).body);
  });

  it('error envelope is stable and non-enumerating for unknown ids', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const r = await p.get('/api/v1/appointments/00000000-0000-4000-8000-000000000000');
    expect(r.status).toBe(404);
    expect(Object.keys(r.body)).toEqual(['error']);
    expect(Object.keys(r.body.error).sort()).toEqual(['code', 'correlationId']);
    expect(r.body.error.code).toBe('NOT_FOUND');
  });
});
