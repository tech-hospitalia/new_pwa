/**
 * Phase 3a clinical encounters (F06 write side, AT12) against real PostgreSQL.
 * Owner decisions 2026-11-30: D1 only the treating (assigned) clinician sees and writes a note; an erroneous signed note is
 * voided with a reason (original retained). D2 release to the patient is explicit, for the note and for each later addendum.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
const DOCTOR = { tenantId: A.id, userId: SEED.users.providerA.id };
const ADMIN = { tenantId: A.id, userId: SEED.users.adminA.id };
const PATIENT = { tenantId: A.id, userId: SEED.users.patientA.id };
/** A second approved clinician in tenant A, created by this file only. */
const OTHER = { userId: randomUUID(), providerId: randomUUID() };
let slotSeq = 0;
const slotBase = Date.UTC(2031, 0, 1) + Math.floor(Math.random() * 3000) * 86_400_000;

beforeAll(async () => {
  S = await startStack();
  await S.admin.query(`INSERT INTO app.users (id, idp_issuer, idp_subject) VALUES ($1, 'it-local', $2)`, [OTHER.userId, `it-other-${OTHER.userId}`]);
  await S.admin.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'provider')`, [A.id, OTHER.userId]);
  await S.admin.query(
    `INSERT INTO app.providers (id, tenant_id, user_id, display_name_ar, display_name_en, status) VALUES ($1, $2, $3, 'طبيب اختبار', 'IT clinician', 'approved')`,
    [OTHER.providerId, A.id, OTHER.userId],
  );
});
afterAll(async () => {
  await S.stop();
});

/** Synthetic booking inserted by the migration role in the given state (no clock dependence). */
async function booking(status = 'checked_in', providerId: string = SEED.providers.aDoctor, patientId: string = SEED.patients.patientA.id) {
  const start = new Date(slotBase + slotSeq++ * 3_600_000);
  const r = await S.admin.query<{ id: string }>(
    `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency,
       cancellation_hours, created_by)
     VALUES ($1, $2, $3, $4, $5, $5::timestamptz + interval '30 minutes', $6::app.booking_status, 0, 0, 'EGP', 24, $7) RETURNING id`,
    [A.id, patientId, providerId, SEED.services.aConsult, start, status, SEED.users.patientA.id],
  );
  return r.rows[0]!.id;
}

type Ctx = { tenantId: string; userId: string };
const asApp = <T>(ctx: Ctx, sql: string, params: unknown[] = []) => S.db.withTenant(ctx, (tx) => tx.query<T & Record<string, unknown>>(sql, params));

async function draft(bookingId: string, note = 'Synthetic note: patient reports mild headache.') {
  const r = await asApp<{ id: string }>(
    DOCTOR,
    `INSERT INTO app.encounters (tenant_id, booking_id, patient_id, provider_id, author_user_id, note)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [A.id, bookingId, SEED.patients.patientA.id, SEED.providers.aDoctor, DOCTOR.userId, note],
  );
  return r.rows[0]!.id as string;
}
const sign = (id: string) =>
  asApp(DOCTOR, `UPDATE app.encounters SET status = 'signed', signed_at = now(), signed_by = $2, version = version + 1 WHERE id = $1`, [id, DOCTOR.userId]);
const release = (id: string) =>
  asApp(DOCTOR, `UPDATE app.encounters SET released_at = now(), released_by = $2, version = version + 1 WHERE id = $1`, [id, DOCTOR.userId]);

describe('schema 0007: encounters RLS (D1)', () => {
  it('assigned clinician can create a draft; admin, other clinician, other tenant and patient see zero rows', async () => {
    const id = await draft(await booking());
    const seen = async (ctx: Ctx) => (await asApp(ctx, 'SELECT id FROM app.encounters WHERE id = $1', [id])).rowCount;
    expect(await seen(DOCTOR)).toBe(1);
    expect(await seen(ADMIN)).toBe(0);
    expect(await seen({ tenantId: A.id, userId: OTHER.userId })).toBe(0);
    expect(await seen({ tenantId: B.id, userId: SEED.users.adminB.id })).toBe(0);
    expect(await seen(PATIENT)).toBe(0); // draft, not released
  });

  it('cannot create a note for another clinician’s booking, for a booking not yet checked in, or as another author', async () => {
    const othersBooking = await booking('checked_in', SEED.providers.aSecond);
    await expect(
      asApp(DOCTOR, `INSERT INTO app.encounters (tenant_id, booking_id, patient_id, provider_id, author_user_id, note) VALUES ($1,$2,$3,$4,$5,'x')`,
        [A.id, othersBooking, SEED.patients.patientA.id, SEED.providers.aSecond, DOCTOR.userId]),
    ).rejects.toThrow(/row-level security/);
    const confirmed = await booking('confirmed');
    await expect(
      asApp(DOCTOR, `INSERT INTO app.encounters (tenant_id, booking_id, patient_id, provider_id, author_user_id, note) VALUES ($1,$2,$3,$4,$5,'x')`,
        [A.id, confirmed, SEED.patients.patientA.id, SEED.providers.aDoctor, DOCTOR.userId]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      asApp(DOCTOR, `INSERT INTO app.encounters (tenant_id, booking_id, patient_id, provider_id, author_user_id, note) VALUES ($1,$2,$3,$4,$5,'x')`,
        [A.id, await booking(), SEED.patients.patientA.id, SEED.providers.aDoctor, OTHER.userId]),
    ).rejects.toThrow(/row-level security/);
  });

  it('patient and provider must match the booking (composite FK), and only one live note per booking', async () => {
    const b = await booking();
    await expect(
      asApp(DOCTOR, `INSERT INTO app.encounters (tenant_id, booking_id, patient_id, provider_id, author_user_id, note) VALUES ($1,$2,$3,$4,$5,'x')`,
        [A.id, b, SEED.patients.patientA2.id, SEED.providers.aDoctor, DOCTOR.userId]),
    ).rejects.toThrow(/foreign key|row-level security/);
    await draft(b);
    await expect(draft(b)).rejects.toThrow(/duplicate key|unique/);
  });

  it('patient sees the note only after explicit release (D2), never a draft', async () => {
    const id = await draft(await booking());
    await sign(id);
    expect((await asApp(PATIENT, 'SELECT id FROM app.encounters WHERE id = $1', [id])).rowCount).toBe(0);
    await release(id);
    expect((await asApp(PATIENT, 'SELECT id FROM app.encounters WHERE id = $1', [id])).rowCount).toBe(1);
    const other = { tenantId: A.id, userId: SEED.users.patientA2.id };
    expect((await asApp(other, 'SELECT id FROM app.encounters WHERE id = $1', [id])).rowCount).toBe(0);
  });

  it('patient and admin cannot write encounters at all', async () => {
    const id = await draft(await booking());
    for (const ctx of [PATIENT, ADMIN]) {
      const r = await asApp(ctx, `UPDATE app.encounters SET note = 'tampered' WHERE id = $1`, [id]);
      expect(r.rowCount).toBe(0);
    }
  });
});

describe('schema 0007: immutability (AT12)', () => {
  it('signed note text cannot be changed, even by its author through hl_app', async () => {
    const id = await draft(await booking());
    await sign(id);
    await expect(asApp(DOCTOR, `UPDATE app.encounters SET note = 'edited after signing' WHERE id = $1`, [id])).rejects.toThrow(/immutable/);
    await expect(asApp(DOCTOR, `UPDATE app.encounters SET status = 'draft', signed_at = NULL, signed_by = NULL WHERE id = $1`, [id])).rejects.toThrow(/immutable|transition/);
  });

  it('release happens once and is never withdrawn', async () => {
    const id = await draft(await booking());
    await sign(id);
    await release(id);
    await expect(asApp(DOCTOR, `UPDATE app.encounters SET released_at = NULL, released_by = NULL WHERE id = $1`, [id])).rejects.toThrow(/immutable/);
  });

  it('a draft cannot be released; a voided note keeps its original text and requires a reason (D1)', async () => {
    const id = await draft(await booking());
    await expect(release(id)).rejects.toThrow(/transition|check constraint/);
    await sign(id);
    await expect(asApp(DOCTOR, `UPDATE app.encounters SET status = 'voided_with_reason' WHERE id = $1`, [id])).rejects.toThrow(/check constraint|reason/);
    await asApp(DOCTOR, `UPDATE app.encounters SET status = 'voided_with_reason', void_reason = 'wrong patient', voided_at = now(), voided_by = $2 WHERE id = $1`,
      [id, DOCTOR.userId]);
    const r = await asApp<{ note: string }>(DOCTOR, 'SELECT note FROM app.encounters WHERE id = $1', [id]);
    expect(r.rows[0]!.note).toMatch(/mild headache/);
    await expect(asApp(DOCTOR, `UPDATE app.encounters SET void_reason = 'changed' WHERE id = $1`, [id])).rejects.toThrow(/immutable/);
  });

  it('after a void, a new note can be written for the same booking', async () => {
    const b = await booking();
    const id = await draft(b);
    await sign(id);
    await asApp(DOCTOR, `UPDATE app.encounters SET status = 'voided_with_reason', void_reason = 'entered in error', voided_at = now(), voided_by = $2 WHERE id = $1`,
      [id, DOCTOR.userId]);
    expect(await draft(b, 'Synthetic corrected note.')).toBeTruthy();
  });

  it('hl_app has no DELETE privilege on encounters or addenda', async () => {
    const id = await draft(await booking());
    await expect(asApp(DOCTOR, 'DELETE FROM app.encounters WHERE id = $1', [id])).rejects.toThrow(/permission denied/);
    await expect(asApp(DOCTOR, 'DELETE FROM app.encounter_addenda')).rejects.toThrow(/permission denied/);
  });
});

describe('schema 0007: addenda', () => {
  async function signedEncounter() {
    const id = await draft(await booking());
    await sign(id);
    return id;
  }
  const addendum = (ctx: Ctx, encounterId: string, body = 'Synthetic addendum: lab result reviewed.') =>
    asApp<{ id: string }>(ctx, `INSERT INTO app.encounter_addenda (tenant_id, encounter_id, author_user_id, body) VALUES ($1,$2,$3,$4) RETURNING id`,
      [A.id, encounterId, ctx.userId, body]);

  it('only the assigned clinician adds addenda, only to a signed note; body is append-only', async () => {
    const d = await draft(await booking());
    await expect(addendum(DOCTOR, d)).rejects.toThrow(/row-level security/);
    const id = await signedEncounter();
    await expect(addendum({ tenantId: A.id, userId: OTHER.userId }, id)).rejects.toThrow(/row-level security/);
    const a = (await addendum(DOCTOR, id)).rows[0]!.id as string;
    await expect(asApp(DOCTOR, `UPDATE app.encounter_addenda SET body = 'changed' WHERE id = $1`, [a])).rejects.toThrow(/permission denied|immutable/);
  });

  it('patient sees an addendum only when both the note and that addendum were released (D2)', async () => {
    const id = await signedEncounter();
    await release(id);
    const a = (await addendum(DOCTOR, id)).rows[0]!.id as string;
    const patientSees = async () => (await asApp(PATIENT, 'SELECT id FROM app.encounter_addenda WHERE id = $1', [a])).rowCount;
    expect(await patientSees()).toBe(0);
    await asApp(DOCTOR, `UPDATE app.encounter_addenda SET released_at = now(), released_by = $2 WHERE id = $1`, [a, DOCTOR.userId]);
    expect(await patientSees()).toBe(1);
    await expect(asApp(DOCTOR, `UPDATE app.encounter_addenda SET released_at = NULL, released_by = NULL WHERE id = $1`, [a])).rejects.toThrow(/immutable/);
    expect((await asApp(ADMIN, 'SELECT id FROM app.encounter_addenda WHERE id = $1', [a])).rowCount).toBe(0);
  });

  it('worker role cannot read encounters or addenda', async () => {
    await expect(S.workerDb.withTenant({ tenantId: A.id }, (tx) => tx.query('SELECT 1 FROM app.encounters LIMIT 1'))).rejects.toThrow(/permission denied/);
    await expect(S.workerDb.withTenant({ tenantId: A.id }, (tx) => tx.query('SELECT 1 FROM app.encounter_addenda LIMIT 1'))).rejects.toThrow(/permission denied/);
  });
});

describe('API: provider encounter lifecycle (F06, AT12)', () => {
  const doctor = () => S.as(A.id, DOCTOR.userId, A.providerHost);
  const path = (bookingId: string) => `/api/v1/provider/appointments/${bookingId}/encounter`;

  it('draft → stale write rejected → sign → no edit → explicit release → addendum released separately', async () => {
    const b = await booking();
    const dr = await doctor();
    const pt = await S.as(A.id, PATIENT.userId, A.host);

    const empty = await dr.get(path(b));
    expect(empty.status).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    expect(empty.body).toMatchObject({ appointment: { id: b, status: 'checked_in' }, encounter: null, addenda: [], voided: [] });

    const created = await dr.put(path(b), { note: 'Synthetic: headache, advised fluids.' });
    expect(created.status).toBe(200);
    expect(created.body).toMatchObject({ status: 'draft', version: 1, releasedAt: null });
    const v2 = await dr.put(path(b), { note: 'Synthetic: headache, advised fluids and rest.', version: 1 });
    expect(v2.body).toMatchObject({ status: 'draft', version: 2 });
    const stale = await dr.put(path(b), { note: 'Second tab overwrite', version: 1 });
    expect([stale.status, stale.body.error.code]).toEqual([409, 'STALE_VERSION']);
    const noVersion = await dr.put(path(b), { note: 'Create again' });
    expect([noVersion.status, noVersion.body.error.code]).toEqual([409, 'STALE_VERSION']);

    const signed = await dr.post(`${path(b)}/sign`, { version: 2 });
    expect(signed.body).toMatchObject({ status: 'signed', version: 3 });
    expect(signed.body.signedAt).toBeTruthy();
    const edit = await dr.put(path(b), { note: 'Edit after signing', version: 3 });
    expect([edit.status, edit.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);

    expect((await pt.get(`/api/v1/appointments/${b}/encounter`)).status).toBe(404);
    const released = await dr.post(`${path(b)}/release`, { version: 3 });
    expect(released.body).toMatchObject({ status: 'signed', version: 4 });
    expect(released.body.releasedAt).toBeTruthy();
    const again = await dr.post(`${path(b)}/release`, { version: 4 });
    expect([again.status, again.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);

    const seen = await pt.get(`/api/v1/appointments/${b}/encounter`);
    expect(seen.status).toBe(200);
    expect(seen.headers['cache-control']).toBe('no-store');
    expect(seen.body.encounter.note).toBe('Synthetic: headache, advised fluids and rest.');
    expect(seen.body.addenda).toEqual([]);
    expect(JSON.stringify(seen.body)).not.toMatch(/author|userId|provider_id/i);

    const add = await dr.post(`${path(b)}/addenda`, { body: 'Synthetic addendum: lab normal.', version: 4 });
    expect(add.status).toBe(200);
    expect(add.body).toMatchObject({ status: 'amended', version: 5 });
    const view = await dr.get(path(b));
    expect(view.body.addenda).toHaveLength(1);
    const addendumId = view.body.addenda[0].id as string;
    expect((await pt.get(`/api/v1/appointments/${b}/encounter`)).body.addenda).toEqual([]);
    const relA = await dr.post(`${path(b)}/addenda/${addendumId}/release`, { version: 5 });
    expect(relA.body).toMatchObject({ status: 'amended', version: 6 });
    const withAdd = await pt.get(`/api/v1/appointments/${b}/encounter`);
    expect(withAdd.body.addenda.map((a: { body: string }) => a.body)).toEqual(['Synthetic addendum: lab normal.']);

    // Outbox: one generic event per release, opaque IDs only, never note text.
    const ob = await S.admin.query<{ topic: string; payload: unknown }>(
      `SELECT topic, payload FROM app.outbox_events WHERE aggregate_id = $1 ORDER BY created_at`, [b]);
    expect(ob.rows.map((r) => r.topic)).toEqual(['encounter.released', 'encounter.addendum_released']);
    expect(JSON.stringify(ob.rows)).not.toMatch(/headache|lab normal/);

    const audit = await S.admin.query<{ action: string }>(
      `SELECT action FROM app.audit_events WHERE resource_type = 'encounter' AND resource_id = $1 AND result = 'allowed'`, [b]);
    expect(new Set(audit.rows.map((r) => r.action))).toEqual(new Set([
      'encounter.view', 'encounter.draft', 'encounter.sign', 'encounter.release', 'encounter.addendum', 'encounter.addendum_release', 'encounter.patient_view',
    ]));
    const leaked = await S.admin.query(`SELECT 1 FROM app.audit_events WHERE purpose LIKE '%headache%' OR resource_id LIKE '%headache%'`);
    expect(leaked.rowCount).toBe(0);
  });

  it('addendum release requires the note itself to be released first', async () => {
    const b = await booking();
    const dr = await doctor();
    await dr.put(path(b), { note: 'Synthetic note.' });
    await dr.post(`${path(b)}/sign`, { version: 1 });
    await dr.post(`${path(b)}/addenda`, { body: 'Synthetic addendum.', version: 2 });
    const id = (await dr.get(path(b))).body.addenda[0].id;
    const r = await dr.post(`${path(b)}/addenda/${id}/release`, { version: 3 });
    expect([r.status, r.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);
  });

  it('void with reason keeps the original, hides it from the patient, and allows a new note (D1)', async () => {
    const b = await booking();
    const dr = await doctor();
    const pt = await S.as(A.id, PATIENT.userId, A.host);
    await dr.put(path(b), { note: 'Synthetic note for the wrong patient.' });
    await dr.post(`${path(b)}/sign`, { version: 1 });
    await dr.post(`${path(b)}/release`, { version: 2 });
    const noReason = await dr.post(`${path(b)}/void`, { version: 3 });
    expect(noReason.status).toBe(422);
    const v = await dr.post(`${path(b)}/void`, { version: 3, reason: 'entered for the wrong patient' });
    expect(v.body).toMatchObject({ status: 'voided_with_reason', voidReason: 'entered for the wrong patient' });
    expect((await pt.get(`/api/v1/appointments/${b}/encounter`)).status).toBe(404);
    const after = await dr.get(path(b));
    expect(after.body.encounter).toBeNull();
    expect(after.body.voided).toHaveLength(1);
    expect(after.body.voided[0].note).toBe('Synthetic note for the wrong patient.');
    const fresh = await dr.put(path(b), { note: 'Synthetic corrected note.' });
    expect(fresh.body).toMatchObject({ status: 'draft', version: 1 });
    const draftVoid = await dr.post(`${path(b)}/void`, { version: 1, reason: 'not allowed on draft' });
    expect([draftVoid.status, draftVoid.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);
  });

  it('booking not yet checked in cannot get a note', async () => {
    const r = await (await doctor()).put(path(await booking('confirmed')), { note: 'too early' });
    expect([r.status, r.body.error.code]).toEqual([409, 'INVALID_TRANSITION']);
  });

  it('other clinician, other tenant and unknown IDs get 404; admin and scheduler roles get 403 (D1)', async () => {
    const b = await booking();
    await (await doctor()).put(path(b), { note: 'Synthetic private note.' });
    const other = await S.as(A.id, OTHER.userId, A.providerHost);
    for (const r of [await other.get(path(b)), await other.put(path(b), { note: 'x', version: 1 }), await other.post(`${path(b)}/sign`, { version: 1 })]) {
      expect([r.status, r.body.error.code]).toEqual([404, 'NOT_FOUND']);
    }
    const admin = await S.as(A.id, ADMIN.userId, A.providerHost);
    expect((await admin.get(path(b))).status).toBe(403);
    const adminB = await S.as(B.id, SEED.users.adminB.id, B.providerHost);
    expect((await adminB.get(path(b))).status).toBe(403);
    const dr = await doctor();
    expect((await dr.get(path(randomUUID()))).status).toBe(404);
    expect((await dr.get(path('not-a-uuid'))).status).toBe(404);
    const otherPatient = await S.as(A.id, SEED.users.patientA2.id, A.host);
    expect((await otherPatient.get(`/api/v1/appointments/${b}/encounter`)).status).toBe(404);
  });

  it('validates input strictly', async () => {
    const b = await booking();
    const dr = await doctor();
    for (const body of [{ note: '' }, { note: 'x'.repeat(20001) }, { note: 'ok', extra: 1 }, { note: 'ok', version: 0 }]) {
      expect((await dr.put(path(b), body)).status).toBe(422);
    }
    await dr.put(path(b), { note: 'ok' });
    await dr.post(`${path(b)}/sign`, { version: 1 });
    expect((await dr.post(`${path(b)}/addenda`, { body: 'x'.repeat(5001), version: 2 })).status).toBe(422);
  });
});
