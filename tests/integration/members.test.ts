/**
 * D-7 (ADR-0017 §6): the tenant members list is paged and audited. It returned every member (with patient names) in one unbounded,
 * unaudited response. Order is unchanged (family name, members without a patient name last, then user id). An optional, allowlisted
 * role filter lets the clinician-onboarding page ask for provider members only; the default still lists every member.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

const A = SEED.tenantA;
const tag = Date.now().toString(36);
let S: Awaited<ReturnType<typeof startStack>>;
const users: string[] = [];

beforeAll(async () => {
  S = await startStack();
  // 60 synthetic patient members (more than one page), plus one provider member without a patient profile.
  for (let i = 0; i < 60; i++) {
    const u = await S.admin.query<{ id: string }>(`INSERT INTO app.users (idp_issuer, idp_subject) VALUES ('it-local', $1) RETURNING id`, [`it-members-${tag}-${i}`]);
    const id = u.rows[0]!.id;
    users.push(id);
    await S.admin.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'patient')`, [A.id, id]);
    await S.admin.query(`INSERT INTO app.patients (tenant_id, user_id, given_name, family_name) VALUES ($1, $2, 'Synthetic', $3)`, [A.id, id, `Member${String(i % 7).padStart(2, '0')}`]);
  }
  const p = await S.admin.query<{ id: string }>(`INSERT INTO app.users (idp_issuer, idp_subject) VALUES ('it-local', $1) RETURNING id`, [`it-members-${tag}-provider`]);
  users.push(p.rows[0]!.id);
  await S.admin.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1, $2, 'provider')`, [A.id, p.rows[0]!.id]);
});
afterAll(async () => {
  await S.admin.query(`DELETE FROM app.patients WHERE user_id = ANY($1::uuid[])`, [users]);
  await S.admin.query(`DELETE FROM app.memberships WHERE user_id = ANY($1::uuid[])`, [users]);
  await S.admin.query(`DELETE FROM app.users WHERE id = ANY($1::uuid[])`, [users]);
  await S.stop();
});

type Member = { userId: string; roles: string[]; name: string | null };
type Page = { items: Member[]; nextCursor: string | null };

async function allPages(path: string): Promise<{ pages: Page[]; items: Member[] }> {
  const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
  const pages: Page[] = [];
  let cursor: string | null = null;
  do {
    const r = await a.get(`${path}${path.includes('?') ? '&' : '?'}${cursor ? `cursor=${encodeURIComponent(cursor)}` : ''}`);
    expect(r.status).toBe(200);
    pages.push(r.body as Page);
    cursor = (r.body as Page).nextCursor;
  } while (cursor && pages.length < 50);
  return { pages, items: pages.flatMap((p) => p.items) };
}

describe('D-7 members list', () => {
  it('pages at 50, with every member exactly once and the original order', async () => {
    const { pages, items } = await allPages('/api/v1/admin/members');
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[0]!.items).toHaveLength(50);
    expect(pages.at(-1)!.nextCursor).toBeNull();
    const ids = items.map((m) => m.userId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const u of users) expect(ids).toContain(u);
    // Same order as before paging: family name (nulls last), then user id.
    const total = Number((await S.admin.query(`SELECT count(DISTINCT user_id) AS n FROM app.memberships WHERE tenant_id = $1`, [A.id])).rows[0].n);
    expect(ids).toHaveLength(total);
    const expected = await S.admin.query<{ user_id: string }>(
      `SELECT m.user_id FROM app.memberships m LEFT JOIN app.patients pt ON pt.tenant_id = m.tenant_id AND pt.user_id = m.user_id
       WHERE m.tenant_id = $1 GROUP BY m.user_id, pt.family_name ORDER BY pt.family_name NULLS LAST, m.user_id`,
      [A.id],
    );
    expect(ids).toEqual(expected.rows.map((r) => r.user_id));
  });

  it('filters by an allowlisted role; the default lists everyone', async () => {
    const { items } = await allPages('/api/v1/admin/members?role=provider');
    expect(items.length).toBeGreaterThan(0);
    for (const m of items) expect(m.roles).toContain('provider');
    expect(items.map((m) => m.userId)).toContain(users.at(-1));
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    expect((await a.get('/api/v1/admin/members?role=superuser')).status).toBe(422);
  });

  it('rejects a malformed cursor', async () => {
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    const r = await a.get('/api/v1/admin/members?cursor=not-a-cursor');
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('records one audit event per page read, with the count and no names', async () => {
    const count = async () => Number((await S.admin.query(`SELECT count(*) AS n FROM app.audit_events WHERE action = 'member.list' AND tenant_id = $1`, [A.id])).rows[0].n);
    const before = await count();
    const a = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    expect((await a.get('/api/v1/admin/members')).status).toBe(200);
    expect(await count()).toBe(before + 1);
    const row = (await S.admin.query(`SELECT * FROM app.audit_events WHERE action = 'member.list' AND tenant_id = $1 ORDER BY id DESC LIMIT 1`, [A.id])).rows[0];
    expect(row).toMatchObject({ actor_user_id: SEED.users.adminA.id, resource_type: 'membership', resource_id: 'results:50', result: 'allowed' });
    expect(JSON.stringify(row)).not.toMatch(/Member0|Synthetic/);
  });
});
