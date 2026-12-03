/**
 * D-23 patient search for HCPs and admins (design §2). Synthetic patients created here have distinctive names per run.
 * Admins search names tenant-wide; clinicians only patients they have a booking with (care relationship, CLAUDE.md §4).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
const B = SEED.tenantB;
const tag = Date.now().toString(36);
let S: Awaited<ReturnType<typeof startStack>>;
const made: { users: string[]; patients: string[]; bookings: string[] } = { users: [], patients: [], bookings: [] };

/** A synthetic patient with an optional past completed booking with one clinician (a care relationship). */
async function patient(given: string, family: string, providerId?: string, minutesAgo = 0): Promise<string> {
  const u = await S.admin.query<{ id: string }>(`INSERT INTO app.users (idp_issuer, idp_subject) VALUES ('it-local', $1) RETURNING id`, [`it-search-${tag}-${given}-${family}`]);
  const userId = u.rows[0]!.id;
  made.users.push(userId);
  const p = await S.admin.query<{ id: string }>(
    `INSERT INTO app.patients (tenant_id, user_id, given_name, family_name) VALUES ($1,$2,$3,$4) RETURNING id`,
    [A.id, userId, given, family],
  );
  const id = p.rows[0]!.id;
  made.patients.push(id);
  if (providerId) {
    const b = await S.admin.query<{ id: string }>(
      `INSERT INTO app.bookings (tenant_id, patient_id, provider_id, service_id, starts_at, ends_at, status, price_minor, tax_minor, currency, cancellation_hours, created_by)
       VALUES ($1,$2,$3,$4, now() - make_interval(mins => $5), now() - make_interval(mins => $5 - 30), 'completed', 0, 0, 'EGP', 24, $6) RETURNING id`,
      [A.id, id, providerId, SEED.services.aConsult, 60 * 24 * 400 + minutesAgo, userId],
    );
    made.bookings.push(b.rows[0]!.id);
  }
  return id;
}

let seen: string; // patient of Dr. Ahmed (providerA's clinician profile)
let other: string; // patient of Dr. Sara only
let arabic: string;

beforeAll(async () => {
  S = await startStack();
  const m = Number.parseInt(tag.slice(-4), 36) % 5000;
  seen = await patient(`Zed${tag}`, 'Seen', SEED.providers.aDoctor, m);
  other = await patient(`Zed${tag}`, 'Other', SEED.providers.aSecond, m + 40);
  arabic = await patient(`سلمى${tag}`, 'التجريبية', SEED.providers.aDoctor, m + 80);
});
afterAll(async () => {
  await S.admin.query(`DELETE FROM app.bookings WHERE id = ANY($1::uuid[])`, [made.bookings]);
  await S.admin.query(`DELETE FROM app.patients WHERE id = ANY($1::uuid[])`, [made.patients]);
  await S.admin.query(`DELETE FROM app.users WHERE id = ANY($1::uuid[])`, [made.users]);
  await S.stop();
});

const ids = (r: { body: { items: { id: string }[] } }) => r.body.items.map((x) => x.id).sort();

describe('D-23 patient search', () => {
  it('a tenant admin finds patients by partial name across the tenant, names only', async () => {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const r = await a.post('/api/v1/admin/patients/search', { q: `zed${tag}` });
    expect(r.status).toBe(200);
    expect(ids(r)).toEqual([seen, other].sort());
    for (const item of r.body.items) expect(Object.keys(item).sort()).toEqual(['familyName', 'givenName', 'id']);
    const ar = await a.post('/api/v1/admin/patients/search', { q: `سلمى${tag}` });
    expect(ids(ar)).toEqual([arabic]);
  });

  it('a clinician finds only patients they have a booking with', async () => {
    const doc = await S.as(A.id, SEED.users.providerA.id, A.providerHost);
    const r = await doc.post('/api/v1/provider/patients/search', { q: `zed${tag}` });
    expect(r.status).toBe(200);
    expect(ids(r)).toEqual([seen]);
  });

  it('other roles, other surfaces and other tenants get nothing', async () => {
    const patientA = await S.as(A.id, SEED.users.patientA.id, A.host);
    expect((await patientA.post('/api/v1/admin/patients/search', { q: `zed${tag}` })).status).toBeGreaterThanOrEqual(403);
    const adminOnPatientHost = await S.as(A.id, SEED.users.adminA.id, A.host);
    expect((await adminOnPatientHost.post('/api/v1/admin/patients/search', { q: `zed${tag}` })).status).toBeGreaterThanOrEqual(403);
    const adminB = await S.as(B.id, SEED.users.adminB.id, B.adminHost);
    const rb = await adminB.post('/api/v1/admin/patients/search', { q: `zed${tag}` });
    expect(rb.status).toBe(200);
    expect(rb.body.items).toEqual([]);
  });

  it('every search is audited without the query text; short queries are refused', async () => {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const before = Number((await S.admin.query<{ n: string }>(`SELECT count(*) AS n FROM app.audit_events WHERE action = 'patient.search'`)).rows[0]!.n);
    await a.post('/api/v1/admin/patients/search', { q: `zed${tag}` });
    const rows = await S.admin.query(`SELECT * FROM app.audit_events WHERE action = 'patient.search' ORDER BY id DESC LIMIT 1`);
    expect(Number((await S.admin.query<{ n: string }>(`SELECT count(*) AS n FROM app.audit_events WHERE action = 'patient.search'`)).rows[0]!.n)).toBe(before + 1);
    expect(JSON.stringify(rows.rows[0])).not.toContain(tag);
    expect(rows.rows[0]).toMatchObject({ tenant_id: A.id, actor_user_id: SEED.users.adminA.id, result: 'allowed' });
    expect((await a.post('/api/v1/admin/patients/search', { q: 'z' })).body.error.code).toBe('VALIDATION_FAILED');
  });

  it('names never travel in a URL: the query-string form does not exist (D-35)', async () => {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    expect((await a.get(`/api/v1/admin/patients/search?q=zed${tag}`)).status).toBe(404);
    const doc = await S.as(A.id, SEED.users.providerA.id, A.providerHost);
    expect((await doc.get(`/api/v1/provider/patients/search?q=zed${tag}`)).status).toBe(404);
    expect((await a.post('/api/v1/admin/patients/search', { q: `zed${tag}`, extra: 1 })).body.error.code).toBe('VALIDATION_FAILED');
  });

  it('searching is rate-limited per user', async () => {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const statuses: number[] = [];
    for (let i = 0; i < 32; i++) statuses.push((await a.post('/api/v1/admin/patients/search', { q: `zed${tag}` })).status);
    expect(statuses).toContain(429);
  });
});
