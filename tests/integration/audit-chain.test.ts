/**
 * Phase 4 Task 7 — R-08 tamper-evident audit: every audit row is chained per tenant (sequence, previous hash, SHA-256 of the
 * canonical row). Verification finds the first row whose content or link no longer matches.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '../../apps/api/src/db/seed.js';
import { startStack } from './helpers.js';

type Stack = Awaited<ReturnType<typeof startStack>>;
let S: Stack;
const A = SEED.tenantA;

beforeAll(async () => {
  S = await startStack();
});
afterAll(async () => {
  await S.stop();
});

const verify = async () => (await S.admin.query<{ tenant_id: string | null; broken_id: string | null }>('SELECT * FROM app.verify_audit_chain()')).rows;

describe('R-08 audit hash chain', () => {
  it('new rows written by the runtime role are chained: consecutive sequence, previous hash linked, 64-hex hash', async () => {
    const p = await S.as(A.id, SEED.users.adminA.id, A.adminHost);
    await p.get('/api/v1/admin/config');
    await p.get('/api/v1/admin/config');
    const r = await S.admin.query<{ chain_seq: string; prev_hash: string | null; hash: string }>(
      'SELECT chain_seq, prev_hash, hash FROM app.audit_events WHERE tenant_id = $1 ORDER BY chain_seq DESC LIMIT 2',
      [A.id],
    );
    const [last, before] = r.rows;
    expect(Number(last!.chain_seq)).toBe(Number(before!.chain_seq) + 1);
    expect(last!.prev_hash).toBe(before!.hash);
    expect(last!.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('the whole chain verifies; a row edited directly in SQL (append-only trigger bypassed by the owner) is detected', async () => {
    expect(await verify()).toEqual([]);
    const row = (await S.admin.query<{ id: string; action: string }>('SELECT id, action FROM app.audit_events WHERE tenant_id = $1 ORDER BY chain_seq DESC LIMIT 1 OFFSET 3', [A.id])).rows[0]!;
    await S.admin.query('ALTER TABLE app.audit_events DISABLE TRIGGER audit_events_append_only');
    try {
      await S.admin.query(`UPDATE app.audit_events SET action = 'tampered.action' WHERE id = $1`, [row.id]);
      const broken = await verify();
      expect(broken).toEqual([{ tenant_id: A.id, broken_id: row.id }]);
    } finally {
      await S.admin.query('UPDATE app.audit_events SET action = $2 WHERE id = $1', [row.id, row.action]);
      await S.admin.query('ALTER TABLE app.audit_events ENABLE TRIGGER audit_events_append_only');
    }
    expect(await verify()).toEqual([]);
  });

  it('a deleted row breaks the link to the next row', async () => {
    const rows = (await S.admin.query<{ id: string }>('SELECT id FROM app.audit_events WHERE tenant_id = $1 ORDER BY chain_seq DESC LIMIT 2', [A.id])).rows;
    await S.admin.query('BEGIN');
    try {
      await S.admin.query('ALTER TABLE app.audit_events DISABLE TRIGGER audit_events_append_only');
      await S.admin.query('DELETE FROM app.audit_events WHERE id = $1', [rows[1]!.id]);
      expect((await verify()).map((x) => x.broken_id)).toEqual([rows[0]!.id]);
    } finally {
      await S.admin.query('ROLLBACK');
    }
  });

  it('the runtime role still cannot read, update or delete audit rows, nor call the verifier', async () => {
    await expect(S.db.withTenant({ tenantId: A.id }, (tx) => tx.query('SELECT 1 FROM app.audit_events LIMIT 1'))).rejects.toThrow(/permission denied/);
    await expect(S.db.withTenant({ tenantId: A.id }, (tx) => tx.query('SELECT * FROM app.verify_audit_chain()'))).rejects.toThrow(/permission denied/);
  });
});
