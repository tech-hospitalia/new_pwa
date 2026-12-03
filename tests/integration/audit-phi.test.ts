/**
 * D-53 amendment (advisor 2026-12-02, HIPAA minimum necessary): audit events record who did what to which resource — never a patient's
 * name or date of birth. A synthetic patient with distinctive names signs up, edits the profile and is searched for by staff (the
 * search terms are the names); then every audit event in the database is scanned for any patient name and for date-shaped values.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
const tag = Date.now().toString(36);
const GIVEN = `Qwaphi${tag}`;
const FAMILY = `Zorbadin${tag}`;
let S: Awaited<ReturnType<typeof startStack>>;
let userId = '';

beforeAll(async () => {
  S = await startStack();
  userId = (await S.admin.query<{ id: string }>(`INSERT INTO app.users (idp_issuer, idp_subject) VALUES ('it-local', $1) RETURNING id`, [`it-phi-${tag}`])).rows[0]!.id;
  await S.admin.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'patient')`, [A.id, userId]);
});
afterAll(async () => {
  // The synthetic user row stays: its audit events (append-only, hash-chained) refer to it.
  await S.admin.query(`DELETE FROM app.sessions WHERE user_id = $1`, [userId]);
  await S.admin.query(`DELETE FROM app.patients WHERE user_id = $1`, [userId]);
  await S.admin.query(`DELETE FROM app.memberships WHERE user_id = $1`, [userId]);
  await S.stop();
});

describe('D-53 no PHI in audit events', () => {
  it('names (and date-of-birth-shaped values) never appear in any audit event', async () => {
    const p = await S.as(A.id, userId, A.host);
    expect((await p.post('/api/v1/patients/me', { givenName: GIVEN, familyName: FAMILY, preferredLocale: 'en' })).status).toBeLessThan(300);
    const me = (await p.get('/api/v1/me')).body.patient as { version: number };
    expect((await p.patch('/api/v1/patients/me', { givenName: GIVEN, familyName: `${FAMILY}x`, preferredLocale: 'en', version: me.version })).status).toBe(200);
    const admin = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    expect((await admin.post('/api/v1/admin/patients/search', { q: FAMILY })).status).toBe(200);
    expect((await admin.post('/api/v1/admin/patients/search', { q: GIVEN })).status).toBe(200);
    expect((await admin.get('/api/v1/admin/members')).status).toBe(200);

    const names = (await S.admin.query<{ n: string }>(`SELECT DISTINCT unnest(ARRAY[given_name, family_name]) AS n FROM app.patients`)).rows
      .map((r) => r.n)
      .filter((n) => n && n.length >= 4);
    expect(names).toContain(GIVEN);
    const events = (await S.admin.query<{ id: string; text: string }>(
      `SELECT id::text, concat_ws(' ', action, resource_type, resource_id, purpose, result, correlation_id) AS text FROM app.audit_events`,
    )).rows;
    expect(events.length).toBeGreaterThan(0);
    const scan = (list: { id: string; text: string }[]) =>
      list.flatMap((e) => [
        ...names.filter((n) => e.text.toLowerCase().includes(n.toLowerCase())).map((n) => `event ${e.id}: name "${n}"`),
        ...(/\b(19|20)\d{2}-\d{2}-\d{2}\b/.test(e.text) ? [`event ${e.id}: date-shaped value`] : []),
      ]);
    // Self-check: the detector finds a planted name and a planted date.
    expect(scan([{ id: 'x', text: `patient.search patient ${GIVEN.toUpperCase()} dob 1990-04-12` }])).toHaveLength(2);
    const leaks = scan(events);
    expect(leaks).toEqual([]);
  });
});
