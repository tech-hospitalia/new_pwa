/**
 * Phase 2 booking slice against real PostgreSQL: F02 consent, F03 catalog, F04 holds/confirm/cancel/reschedule,
 * AT03 concurrency, idempotency, booking RLS. All times come from generated slots (no clock assumptions).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { idemKey, startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;
const B = SEED.tenantB;
const today = () => new Date().toISOString().slice(0, 10);

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});

async function freeSlots(serviceId: string, host = A.host, providerId?: string) {
  const q = `?from=${today()}&days=7${providerId ? `&providerId=${providerId}` : ''}`;
  const r = await S.call('GET', `/api/v1/services/${serviceId}/availability${q}`, { host });
  expect(r.status).toBe(200);
  return r.body.items as { providerId: string; startsAt: string; endsAt: string }[];
}

async function holdAndConfirm(p: Awaited<ReturnType<Stack['as']>>, slot: { providerId: string; startsAt: string }, serviceId = SEED.services.aConsult) {
  const h = await p.post('/api/v1/appointments', { serviceId, providerId: slot.providerId, startsAt: slot.startsAt }, { 'idempotency-key': idemKey() });
  expect(h.status).toBe(201);
  const c = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
  expect(c.status).toBe(200);
  return c.body;
}

describe('F03 catalog', () => {
  it('lists only this tenant’s active services with bookable providers; disabled modalities hidden', async () => {
    const a = await S.call('GET', '/api/v1/services', { host: A.host });
    expect(a.status).toBe(200);
    const codes = a.body.items.map((s: { code: string }) => s.code).sort();
    expect(codes).toEqual(['gp-consult', 'gp-follow-up']);
    expect(JSON.stringify(a.body)).not.toMatch(/video-follow-up|home-nursing|retired-service|family-medicine/);
    const b = await S.call('GET', '/api/v1/services', { host: B.host });
    expect(b.body.items.map((s: { code: string }) => s.code)).toEqual(['family-medicine']);
    expect(b.body.items[0]).toMatchObject({ currency: 'SAR', priceMinor: 20000, taxMinor: 3000 });
  });

  it('filters by modality, category and text; rejects unknown filters', async () => {
    const video = await S.call('GET', '/api/v1/services?modality=video', { host: A.host });
    expect(video.body.items).toEqual([]);
    const cat = await S.call('GET', '/api/v1/services?category=general-practice&q=follow', { host: A.host });
    expect(cat.body.items.map((s: { code: string }) => s.code)).toEqual(['gp-follow-up']);
    const bad = await S.call('GET', '/api/v1/services?tenantId=x', { host: A.host });
    expect(bad.status).toBe(422);
  });

  it('service detail lists only approved providers with verified credentials; cross-tenant and hidden IDs are 404', async () => {
    const d = await S.call('GET', `/api/v1/services/${SEED.services.aConsult}`, { host: A.host });
    expect(d.status).toBe(200);
    const ids = d.body.providers.map((p: { id: string }) => p.id).sort();
    expect(ids).toEqual([SEED.providers.aDoctor, SEED.providers.aSecond].sort());
    expect(d.body.providers[0].credentials[0]).toMatchObject({ type: 'medical_license' });
    for (const [host, id] of [
      [B.host, SEED.services.aConsult],
      [A.host, SEED.services.bConsult],
      [A.host, SEED.services.aVideo],
      [A.host, SEED.services.aInactive],
    ]) {
      const r = await S.call('GET', `/api/v1/services/${id}`, { host });
      expect([id, r.status]).toEqual([id, 404]);
    }
  });

  it('availability: tenant timezone, only bookable providers, nothing for other tenants’ services', async () => {
    const slots = await freeSlots(SEED.services.aConsult);
    expect(slots.length).toBeGreaterThan(0);
    expect(new Set(slots.map((s) => s.providerId))).not.toContain(SEED.providers.aPending);
    // Cairo clinic hours 09:00–13:00 local.
    for (const s of slots.slice(0, 20)) {
      const h = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Africa/Cairo' }).format(new Date(s.startsAt)));
      expect(h).toBeGreaterThanOrEqual(9);
      expect(h).toBeLessThan(13);
    }
    const cross = await S.call('GET', `/api/v1/services/${SEED.services.aConsult}/availability?from=${today()}&days=7`, { host: B.host });
    expect(cross.status).toBe(404);
  });
});

describe('F02 consent ledger', () => {
  it('booking is refused until required consents are granted at current versions; marketing never required', async () => {
    const c = await S.as(A.id, SEED.users.patientA2.id, A.host);
    await c.post('/api/v1/consents', { decisions: [{ purpose: 'clinical_processing', decision: 'withdrawn' }] });
    const st = await c.get('/api/v1/consents/me');
    expect(st.body.bookingAllowed).toBe(false);
    expect(st.body.purposes.find((p: { purpose: string }) => p.purpose === 'marketing')).toMatchObject({ required: false, decision: null });
    const [slot] = await freeSlots(SEED.services.aConsult);
    const r = await c.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() });
    expect([r.status, r.body.error.code]).toEqual([403, 'CONSENT_REQUIRED']);
    const again = await c.post('/api/v1/consents', { decisions: [{ purpose: 'clinical_processing', decision: 'granted' }] });
    expect(again.body.bookingAllowed).toBe(true);
    // Withdrawal is recorded, never deleted.
    // Append-only across runs, so assert on the newest entries.
    const rows = await S.admin.query(
      `SELECT decision FROM app.consents WHERE user_id = $1 AND purpose = 'clinical_processing' ORDER BY id DESC LIMIT 2`,
      [SEED.users.patientA2.id],
    );
    expect(rows.rows.map((r) => r.decision)).toEqual(['granted', 'withdrawn']);
  });

  it('client cannot choose the consent version; ledger is append-only even for the migrator', async () => {
    const c = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const r = await c.post('/api/v1/consents', { decisions: [{ purpose: 'marketing', decision: 'granted', version: 'v999' }] });
    expect(r.status).toBe(422);
    await expect(S.admin.query('UPDATE app.consents SET decision = decision')).rejects.toThrow(/append-only/);
  });
});

describe('F04 holds and confirmation', () => {
  it('hold → confirm; price snapshot; confirmed slot disappears from availability', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const [slot] = await freeSlots(SEED.services.aConsult);
    const appt = await holdAndConfirm(p, slot!);
    expect(appt).toMatchObject({ status: 'confirmed', paymentStatus: 'not_required', priceMinor: 50000, currency: 'EGP', holdExpiresAt: null });
    const after = await freeSlots(SEED.services.aConsult, A.host, slot!.providerId);
    expect(after.find((s) => s.startsAt === slot!.startsAt)).toBeUndefined();
    const list = await p.get('/api/v1/appointments?scope=upcoming');
    expect(list.body.items.map((x: { id: string }) => x.id)).toContain(appt.id);
  });

  it('rejects start times that are not generated slots (arbitrary times, wrong provider, pending provider)', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const [slot] = await freeSlots(SEED.services.aConsult);
    const off = new Date(new Date(slot!.startsAt).getTime() + 7 * 60_000).toISOString();
    for (const body of [
      { serviceId: SEED.services.aConsult, providerId: slot!.providerId, startsAt: off },
      { serviceId: SEED.services.aConsult, providerId: SEED.providers.aPending, startsAt: slot!.startsAt },
      { serviceId: SEED.services.aConsult, providerId: SEED.providers.bDoctor, startsAt: slot!.startsAt },
    ]) {
      const r = await p.post('/api/v1/appointments', body, { 'idempotency-key': idemKey() });
      expect(r.body.error.code).toBe('SLOT_UNAVAILABLE');
    }
    const video = await p.post('/api/v1/appointments', { serviceId: SEED.services.aVideo, providerId: SEED.providers.aDoctor, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() });
    expect(video.status).toBe(404);
  });

  it('AT03: concurrent holds on one slot by different patients → exactly one succeeds', async () => {
    const slots = await freeSlots(SEED.services.aConsult);
    const slot = slots[slots.length - 1]!;
    const p1 = await S.as(A.id, SEED.users.patientA.id, A.host);
    const p2 = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const body = { serviceId: SEED.services.aConsult, providerId: slot.providerId, startsAt: slot.startsAt };
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => (i % 2 ? p1 : p2).post('/api/v1/appointments', body, { 'idempotency-key': idemKey() })),
    );
    const ok = results.filter((r) => r.status === 201);
    expect(ok).toHaveLength(1);
    // Losers fail on the slot conflict, or on the one-hold-per-patient cap if their own earlier attempt won.
    expect(results.filter((r) => r.status !== 201).every((r) => ['SLOT_UNAVAILABLE', 'HOLD_LIMIT'].includes(r.body.error.code))).toBe(true);
    expect(results.filter((r) => r.status === 409).length).toBeGreaterThan(0);
    const db = await S.admin.query(
      `SELECT count(*)::int n FROM app.bookings WHERE provider_id = $1 AND starts_at = $2 AND status IN ('slot_held','confirmed')`,
      [slot.providerId, slot.startsAt],
    );
    expect(db.rows[0].n).toBe(1);
    // Release the winning hold so later tests are not affected by the per-patient hold cap.
    const winner = ok[0]!;
    const owner = (await p1.get(`/api/v1/appointments/${winner.body.id}`)).status === 200 ? p1 : p2;
    await owner.post(`/api/v1/appointments/${winner.body.id}/cancel`, { version: winner.body.version, reason: 'other' });
  });

  it('AT03 (DB layer): exclusion constraint rejects an overlapping insert even if the API check were bypassed', async () => {
    const r = await S.admin.query(`SELECT provider_id, starts_at, ends_at, patient_id, service_id FROM app.bookings WHERE status = 'confirmed' LIMIT 1`);
    const b = r.rows[0];
    await expect(
      S.admin.query(
        `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency, cancellation_hours, created_by)
         VALUES ($1,$2,$3,$4,$5::timestamptz + interval '10 minutes',$6::timestamptz + interval '10 minutes','confirmed',0,0,'EGP',24,$7)`,
        [A.id, SEED.patients.patientA2.id, b.provider_id, b.service_id, b.starts_at, b.ends_at, SEED.users.patientA2.id],
      ),
    ).rejects.toThrow(/bookings_provider_no_overlap/);
  });

  it('a patient cannot hold two overlapping appointments with different providers', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const slots = await freeSlots(SEED.services.aConsult);
    const t = slots.find((s) => slots.some((o) => o.startsAt === s.startsAt && o.providerId !== s.providerId))!;
    const other = slots.find((o) => o.startsAt === t.startsAt && o.providerId !== t.providerId)!;
    // Confirm the first so the hold cap does not apply; the patient-overlap exclusion constraint must still refuse.
    const first = await holdAndConfirm(p, t);
    const second = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: other.providerId, startsAt: other.startsAt }, { 'idempotency-key': idemKey() });
    expect(second.body.error.code).toBe('SLOT_UNAVAILABLE');
    await p.post(`/api/v1/appointments/${first.id}/cancel`, { version: first.version, reason: 'other' });
  });

  it('expired hold frees the slot and cannot be confirmed', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const slots = await freeSlots(SEED.services.aConsult);
    const slot = slots[Math.floor(slots.length / 2)]!;
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot.providerId, startsAt: slot.startsAt }, { 'idempotency-key': idemKey() });
    expect(h.status).toBe(201);
    await S.admin.query(`UPDATE app.bookings SET hold_expires_at = now() - interval '1 second' WHERE id = $1`, [h.body.id]);
    const c = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
    expect(c.body.error.code).toBe('SLOT_UNAVAILABLE');
    const p2 = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const retake = await p2.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot.providerId, startsAt: slot.startsAt }, { 'idempotency-key': idemKey() });
    expect(retake.status).toBe(201);
    const old = await S.admin.query('SELECT status FROM app.bookings WHERE id = $1', [h.body.id]);
    expect(old.rows[0].status).toBe('expired');
    await p2.post(`/api/v1/appointments/${retake.body.id}/cancel`, { version: retake.body.version, reason: 'other' });
  });
});

describe('idempotency and concurrency control', () => {
  it('same key + same body replays without a second booking; same key + different body is rejected', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const slots = await freeSlots(SEED.services.aFollowUp);
    const key = idemKey();
    const body = { serviceId: SEED.services.aFollowUp, providerId: slots[0]!.providerId, startsAt: slots[0]!.startsAt };
    const [r1, r2] = await Promise.all([p.post('/api/v1/appointments', body, { 'idempotency-key': key }), p.post('/api/v1/appointments', body, { 'idempotency-key': key })]);
    expect([r1.status, r2.status]).toEqual([201, 201]);
    expect(r1.body.id).toBe(r2.body.id);
    expect([r1.headers['idempotent-replayed'], r2.headers['idempotent-replayed']]).toContain('true');
    const n = await S.admin.query(`SELECT count(*)::int n FROM app.bookings WHERE id = $1`, [r1.body.id]);
    expect(n.rows[0].n).toBe(1);
    const mismatch = await p.post('/api/v1/appointments', { ...body, startsAt: slots[1]!.startsAt }, { 'idempotency-key': key });
    expect([mismatch.status, mismatch.body.error.code]).toEqual([422, 'IDEMPOTENCY_MISMATCH']);
    // Key is scoped to the actor: another patient using the same key does not get this booking.
    const other = await S.as(A.id, SEED.users.patientA.id, A.host);
    const o = await other.post('/api/v1/appointments', body, { 'idempotency-key': key });
    expect(o.body.id).not.toBe(r1.body.id);
    await p.post(`/api/v1/appointments/${r1.body.id}/cancel`, { version: r1.body.version, reason: 'other' });
  });

  it('missing idempotency key is rejected; stale version rejected', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const [slot] = await freeSlots(SEED.services.aFollowUp);
    const nokey = await p.post('/api/v1/appointments', { serviceId: SEED.services.aFollowUp, providerId: slot!.providerId, startsAt: slot!.startsAt });
    expect(nokey.status).toBe(422);
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aFollowUp, providerId: slot!.providerId, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() });
    const stale = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version + 5 }, { 'idempotency-key': idemKey() });
    expect(stale.body.error.code).toBe('STALE_VERSION');
    await p.post(`/api/v1/appointments/${h.body.id}/cancel`, { version: h.body.version, reason: 'other' });
  });
});

describe('cancel and reschedule', () => {
  it('reschedule moves the same booking; old slot freed; concurrent reschedules to one slot → one wins', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const slots = (await freeSlots(SEED.services.aConsult, A.host, SEED.providers.aSecond)).filter((s) => new Date(s.startsAt).getTime() > Date.now() + 26 * 3_600_000);
    const appt = await holdAndConfirm(p, slots[0]!);
    const target = slots[3]!;
    const r = await p.post(`/api/v1/appointments/${appt.id}/reschedule`, { version: appt.version, startsAt: target.startsAt });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: appt.id, startsAt: target.startsAt, status: 'confirmed', version: appt.version + 1 });
    const free = await freeSlots(SEED.services.aConsult, A.host, SEED.providers.aSecond);
    expect(free.map((s) => s.startsAt)).toContain(slots[0]!.startsAt);
    const stale = await p.post(`/api/v1/appointments/${appt.id}/reschedule`, { version: appt.version, startsAt: slots[5]!.startsAt });
    expect(stale.body.error.code).toBe('STALE_VERSION');

    // Two different patients race to reschedule into the same free slot.
    const p1 = await S.as(A.id, SEED.users.patientA.id, A.host);
    const a1 = await holdAndConfirm(p1, slots[6]!);
    const race = slots[8]!;
    const [x, y] = await Promise.all([
      p.post(`/api/v1/appointments/${appt.id}/reschedule`, { version: r.body.version, startsAt: race.startsAt }),
      p1.post(`/api/v1/appointments/${a1.id}/reschedule`, { version: a1.version, startsAt: race.startsAt }),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
  });

  it('cancellation inside the policy window is refused; outside it succeeds and frees the slot', async () => {
    const p = await S.as(A.id, SEED.users.patientA.id, A.host);
    const slots = await freeSlots(SEED.services.aConsult, A.host, SEED.providers.aDoctor);
    const far = slots.filter((s) => new Date(s.startsAt).getTime() > Date.now() + 30 * 3_600_000).at(-2)!;
    const appt = await holdAndConfirm(p, far);
    // Simulate an approaching appointment: move the start inside the 24h window (fixture change as migrator).
    const orig = await S.admin.query('SELECT starts_at, ends_at FROM app.bookings WHERE id = $1', [appt.id]);
    // The new time must be free for this clinician and this patient (both exclusion constraints). A fixed "now + 3 h" collided
    // with the clinic's first slot of the day whenever the suite ran between 03:30 and 04:30 UTC (CI pipeline 3141044683).
    await S.admin.query(
      `UPDATE app.bookings k SET starts_at = g, ends_at = g + interval '30 minutes'
       FROM (SELECT g FROM generate_series(now() + interval '1 hour', now() + interval '23 hours', interval '5 minutes') AS g
             WHERE NOT EXISTS (SELECT 1 FROM app.bookings o, app.bookings me WHERE me.id = $1 AND o.id <> me.id AND o.tenant_id = me.tenant_id
                 AND (o.provider_id = me.provider_id OR o.patient_id = me.patient_id)
                 AND o.status IN ('slot_held', 'payment_pending', 'confirmed', 'checked_in', 'in_progress', 'service_delivered', 'completed')
                 AND tstzrange(o.starts_at, o.ends_at, '[)') && tstzrange(g, g + interval '30 minutes', '[)'))
             ORDER BY g LIMIT 1) free
       WHERE k.id = $1`,
      [appt.id],
    );
    try {
      expect((await S.admin.query(`SELECT starts_at < now() + interval '24 hours' AS inside FROM app.bookings WHERE id = $1`, [appt.id])).rows[0].inside).toBe(true);
      const inside = await p.post(`/api/v1/appointments/${appt.id}/cancel`, { version: appt.version, reason: 'patient_request' });
      expect(inside.body.error.code).toBe('POLICY_WINDOW');
    } finally {
      await S.admin.query('UPDATE app.bookings SET starts_at = $2, ends_at = $3 WHERE id = $1', [appt.id, orig.rows[0].starts_at, orig.rows[0].ends_at]);
    }
    const ok = await p.post(`/api/v1/appointments/${appt.id}/cancel`, { version: appt.version, reason: 'patient_request' });
    expect(ok.body.status).toBe('cancelled');
    const twice = await p.post(`/api/v1/appointments/${appt.id}/cancel`, { version: ok.body.version, reason: 'patient_request' });
    expect(twice.body.error.code).toBe('INVALID_TRANSITION');
  });
});

describe('AT02 booking isolation', () => {
  it('patients cannot read or act on another patient’s booking (same tenant or cross-tenant)', async () => {
    const p1 = await S.as(A.id, SEED.users.patientA.id, A.host);
    const slots = await freeSlots(SEED.services.aFollowUp);
    const appt = await holdAndConfirm(p1, slots[2]!, SEED.services.aFollowUp);
    const p2 = await S.as(A.id, SEED.users.patientA2.id, A.host);
    expect((await p2.get(`/api/v1/appointments/${appt.id}`)).status).toBe(404);
    expect((await p2.post(`/api/v1/appointments/${appt.id}/cancel`, { version: appt.version, reason: 'other' })).status).toBe(404);
    expect((await p2.get('/api/v1/appointments')).body.items.map((x: { id: string }) => x.id)).not.toContain(appt.id);
    const pb = await S.as(B.id, SEED.users.patientB.id, B.host);
    expect((await pb.get(`/api/v1/appointments/${appt.id}`)).status).toBe(404);
  });

  it('runtime role: booking rows are invisible without the right relationship', async () => {
    const { db } = S;
    const asProviderSecond = await db.withTenant({ tenantId: A.id, userId: SEED.users.patientB.id }, (tx) => tx.query('SELECT count(*)::int n FROM app.bookings'));
    expect(asProviderSecond.rows[0].n).toBe(0);
    const asB = await db.withTenant({ tenantId: B.id, userId: SEED.users.adminB.id }, (tx) => tx.query(`SELECT count(*)::int n FROM app.bookings WHERE tenant_id = $1`, [A.id]));
    expect(asB.rows[0].n).toBe(0);
    const anon = await db.withTenant({ tenantId: A.id }, (tx) => tx.query('SELECT count(*)::int n FROM app.bookings'));
    expect(anon.rows[0].n).toBe(0);
  });

  it('booking identity and price snapshot cannot be rewritten, even by staff with update rights', async () => {
    const b = await S.admin.query(`SELECT id FROM app.bookings WHERE status = 'confirmed' LIMIT 1`);
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.adminA.id }, (tx) => tx.query('UPDATE app.bookings SET price_minor = 1 WHERE id = $1', [b.rows[0].id])),
    ).rejects.toThrow(/permission denied/);
    // Column grants: the runtime role cannot touch payment status at all.
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.adminA.id }, (tx) => tx.query(`UPDATE app.bookings SET payment_status = 'paid' WHERE id = $1`, [b.rows[0].id])),
    ).rejects.toThrow(/permission denied/);
    // Snapshot immutable even for the privileged migration role (trigger, not just grants).
    await expect(S.admin.query('UPDATE app.bookings SET price_minor = 1 WHERE id = $1', [b.rows[0].id])).rejects.toThrow(/immutable/);
    await expect(S.admin.query('UPDATE app.bookings SET cancellation_hours = 0 WHERE id = $1', [b.rows[0].id])).rejects.toThrow(/immutable/);
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.adminA.id }, (tx) =>
        tx.query('UPDATE app.bookings SET patient_id = $2 WHERE id = $1', [b.rows[0].id, SEED.patients.patientA2.id]),
      ),
    ).rejects.toThrow(/permission denied|immutable/);
  });
});

describe('security review regressions', () => {
  it('allows only one unexpired hold per patient (owner decision ADR-0007)', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const slots = (await freeSlots(SEED.services.aConsult, A.host, SEED.providers.aSecond)).filter((_, i) => i % 3 === 0);
    const ids: { id: string; version: number }[] = [];
    const codes: (number | string)[] = [];
    for (const slot of slots.slice(0, 4)) {
      const r = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slot.providerId, startsAt: slot.startsAt }, { 'idempotency-key': idemKey() });
      codes.push(r.status === 201 ? 201 : r.body.error.code);
      if (r.status === 201) ids.push(r.body);
    }
    expect(codes).toEqual([201, 'HOLD_LIMIT', 'HOLD_LIMIT', 'HOLD_LIMIT']);
    expect(ids).toHaveLength(1);
    // Releasing the hold allows a new one.
    await p.post(`/api/v1/appointments/${ids[0]!.id}/cancel`, { version: ids[0]!.version, reason: 'other' });
    const again = await p.post('/api/v1/appointments', { serviceId: SEED.services.aConsult, providerId: slots[1]!.providerId, startsAt: slots[1]!.startsAt }, { 'idempotency-key': idemKey() });
    expect(again.status).toBe(201);
    ids.splice(0, 1, again.body);
    for (const h of ids) await p.post(`/api/v1/appointments/${h.id}/cancel`, { version: h.version, reason: 'other' });
  });

  it('consent withdrawn during a hold blocks confirmation', async () => {
    const p = await S.as(A.id, SEED.users.patientA2.id, A.host);
    const [slot] = await freeSlots(SEED.services.aFollowUp);
    const h = await p.post('/api/v1/appointments', { serviceId: SEED.services.aFollowUp, providerId: slot!.providerId, startsAt: slot!.startsAt }, { 'idempotency-key': idemKey() });
    expect(h.status).toBe(201);
    await p.post('/api/v1/consents', { decisions: [{ purpose: 'terms_of_use', decision: 'withdrawn' }] });
    const c = await p.post(`/api/v1/appointments/${h.body.id}/confirm`, { version: h.body.version }, { 'idempotency-key': idemKey() });
    expect(c.body.error.code).toBe('CONSENT_REQUIRED');
    await p.post('/api/v1/consents', { decisions: [{ purpose: 'terms_of_use', decision: 'granted' }] });
    await p.post(`/api/v1/appointments/${h.body.id}/cancel`, { version: h.body.version, reason: 'other' });
  });

  it('status events cannot be inserted for bookings the caller cannot see', async () => {
    const other = await S.admin.query(`SELECT id FROM app.bookings WHERE tenant_id = $1 AND patient_id = $2 LIMIT 1`, [A.id, SEED.patients.patientA.id]);
    await expect(
      S.db.withTenant({ tenantId: A.id, userId: SEED.users.patientA2.id }, (tx) =>
        tx.query(`INSERT INTO app.booking_status_events (tenant_id, booking_id, to_status) VALUES ($1,$2,'completed')`, [A.id, other.rows[0].id]),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});

