/**
 * D-3 (ADR-0016 §3), measured: the bookings policies called app.current_patient_id(), app.current_provider_id() and app.has_role()
 * once per row (SECURITY DEFINER SQL functions are not inlined). At ~100k synthetic bookings the admin 30-day metrics query took
 * 1,128 ms and a filtered admin list 427 ms; with each call as a scalar subquery the planner evaluates it once per statement
 * (InitPlan): 7 ms and 4 ms. Same functions, same arguments, same result — the isolation suites are the semantic check.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

let S: Awaited<ReturnType<typeof startStack>>;
beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});

const HELPERS = ['app.current_tenant_id()', 'app.current_patient_id()', 'app.current_provider_id()', "app.has_role("];

describe('D-3: bookings policies evaluate their helper functions once per statement', () => {
  it.each(['read', 'update_visible'])('policy %s wraps every helper call in a scalar subquery', async (name) => {
    const r = await S.admin.query<{ qual: string }>(`SELECT qual FROM pg_policies WHERE schemaname = 'app' AND tablename = 'bookings' AND policyname = $1`, [name]);
    const qual = r.rows[0]!.qual;
    for (const h of HELPERS) {
      const bare = qual.split(h).length - 1;
      const wrapped = qual.split(`SELECT ${h}`).length - 1;
      expect({ helper: h, bare, wrapped }).toEqual({ helper: h, bare: wrapped, wrapped });
    }
  });

  it('the admin metrics query filters on InitPlan values, not per-row function calls', async () => {
    const plan = await S.db.withTenant({ tenantId: SEED.tenantA.id, userId: SEED.users.adminA.id }, async (tx) =>
      (await tx.query<{ 'QUERY PLAN': string }>(`EXPLAIN SELECT status::text, count(*) FROM app.bookings WHERE starts_at >= now() - interval '30 days' GROUP BY status`)).rows
        .map((x) => x['QUERY PLAN'])
        .join('\n'),
    );
    expect(plan).toContain('InitPlan');
    expect(plan).not.toMatch(/Filter: .*app\.(has_role|current_patient_id|current_provider_id)\(/);
  });
});
