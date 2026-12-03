/**
 * AT02 (database layer), CLAUDE.md §4: FORCE RLS, transaction-local context, pool reuse, runtime role privileges.
 * Runs as hl_app against real PostgreSQL (hl_test).
 */
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Database } from '../../apps/api/src/db/database.js';
import { SEED } from '../../apps/api/src/db/seed.js';
import { testEnv } from './env.js';

const { appUrl, migratorUrl } = testEnv();
const A = SEED.tenantA.id;
const B = SEED.tenantB.id;
let db: Database;
let admin: pg.Client;

const TENANT_TABLES = ['tenant_domains', 'tenant_config_versions', 'memberships', 'patients', 'auth_requests', 'sessions'];

beforeAll(async () => {
  db = new Database(appUrl, 1); // single connection makes pool reuse deterministic
  admin = new pg.Client({ connectionString: migratorUrl });
  await admin.connect();
});
afterAll(async () => {
  await db.close();
  await admin.end();
});

describe('runtime role posture', () => {
  it('hl_app is not superuser, cannot bypass RLS, owns nothing', async () => {
    const r = await db.withoutTenant((tx) =>
      tx.query(`SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`),
    );
    expect(r.rows[0]).toEqual({ current_user: 'hl_app', rolsuper: false, rolbypassrls: false });
    const owned = await admin.query(`SELECT count(*)::int n FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = 'hl_app'`);
    expect(owned.rows[0].n).toBe(0);
  });

  it('every app table with tenant_id has RLS enabled and forced (guards future migrations)', async () => {
    const r = await admin.query(`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'app' AND c.relkind = 'r'
        AND (EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
             OR c.relname IN ('tenants','users'))`);
    expect(r.rows.length).toBeGreaterThanOrEqual(9);
    for (const row of r.rows) expect([row.relname, row.relrowsecurity, row.relforcerowsecurity]).toEqual([row.relname, true, true]);
  });

  it('cannot run DDL', async () => {
    await expect(db.withoutTenant((tx) => tx.query('CREATE TABLE app.evil (id int)'))).rejects.toThrow(/permission denied/);
    await expect(db.withoutTenant((tx) => tx.query('ALTER TABLE app.patients DISABLE ROW LEVEL SECURITY'))).rejects.toThrow(/must be owner/);
  });

  it('audit is insert-only: no read, update or delete', async () => {
    await expect(db.withTenant({ tenantId: A }, (tx) => tx.query('SELECT * FROM app.audit_events'))).rejects.toThrow(/permission denied/);
    await expect(db.withTenant({ tenantId: A }, (tx) => tx.query('DELETE FROM app.audit_events'))).rejects.toThrow(/permission denied/);
    await db.withTenant({ tenantId: A }, (tx) =>
      tx.query(`INSERT INTO app.audit_events (tenant_id, action, resource_type, result, correlation_id) VALUES ($1,'test','test','allowed','t')`, [A]),
    );
    // Even the privileged migration role cannot rewrite or remove audit history.
    await expect(admin.query('UPDATE app.audit_events SET result = result')).rejects.toThrow(/append-only/);
    await expect(admin.query('DELETE FROM app.audit_events')).rejects.toThrow(/append-only/);
    await expect(admin.query('TRUNCATE app.audit_events')).rejects.toThrow(/append-only/);
    // Cross-tenant audit insert is refused.
    await expect(
      db.withTenant({ tenantId: A }, (tx) =>
        tx.query(`INSERT INTO app.audit_events (tenant_id, action, resource_type, result, correlation_id) VALUES ($1,'x','x','allowed','t')`, [B]),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});

describe('tenant context', () => {
  it('missing context returns zero rows from every tenant-owned table', async () => {
    for (const t of ['tenants', 'users', ...TENANT_TABLES]) {
      // Identifier from a fixed constant list; cannot be a bound parameter.
      // eslint-disable-next-line no-restricted-syntax
      const r = await db.withoutTenant((tx) => tx.query(`SELECT count(*)::int n FROM app.${pg.escapeIdentifier(t)}`));
      expect([t, r.rows[0].n]).toEqual([t, 0]);
    }
  });

  it('tenant A context never sees tenant B rows', async () => {
    await db.withTenant({ tenantId: A }, async (tx) => {
      const t = await tx.query('SELECT id FROM app.tenants');
      expect(t.rows.map((r) => r.id)).toEqual([A]);
      for (const table of ['tenant_domains', 'tenant_config_versions', 'memberships']) {
        // eslint-disable-next-line no-restricted-syntax
        const r = await tx.query(`SELECT count(*)::int n FROM app.${pg.escapeIdentifier(table)} WHERE tenant_id <> $1`, [A]);
        expect([table, r.rows[0].n]).toEqual([table, 0]);
      }
      const direct = await tx.query('SELECT * FROM app.tenants WHERE id = $1', [B]);
      expect(direct.rowCount).toBe(0);
    });
  });

  it('cannot write rows into another tenant (WITH CHECK)', async () => {
    await expect(
      db.withTenant({ tenantId: A, userId: SEED.users.patientA.id }, (tx) =>
        tx.query(`INSERT INTO app.patients (tenant_id, user_id, given_name, family_name) VALUES ($1,$2,'x','y')`, [B, SEED.users.patientA.id]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      db.withTenant({ tenantId: A }, (tx) =>
        tx.query(
          `INSERT INTO app.auth_requests (tenant_id, state_hash, nonce, code_verifier, redirect_uri, return_to, expires_at)
           VALUES ($1,'h-cross','n','v','http://x','/', now())`,
          [B],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('patients: only the owning user sees the record, even inside the right tenant', async () => {
    const own = await db.withTenant({ tenantId: A, userId: SEED.users.patientA.id }, (tx) => tx.query('SELECT id FROM app.patients'));
    expect(own.rows.map((r) => r.id)).toEqual([SEED.patients.patientA.id]);
    // Phase 2: a provider sees exactly the patients with a booking assigned to them (care relationship), nobody else.
    const provider = await db.withTenant({ tenantId: A, userId: SEED.users.providerA.id }, (tx) => tx.query('SELECT id FROM app.patients ORDER BY id'));
    const expected = await admin.query(
      `SELECT DISTINCT b.patient_id AS id FROM app.bookings b WHERE b.tenant_id = $1 AND b.provider_id = $2 ORDER BY 1`,
      [A, SEED.providers.aDoctor],
    );
    expect(provider.rows.map((r) => r.id)).toEqual(expected.rows.map((r) => r.id));
    const crossUser = await db.withTenant({ tenantId: A, userId: SEED.users.patientB.id }, (tx) => tx.query('SELECT id FROM app.patients'));
    expect(crossUser.rowCount).toBe(0);
  });

  it('users cannot self-assign privileged roles', async () => {
    await expect(
      db.withTenant({ tenantId: B, userId: SEED.users.patientB.id }, (tx) =>
        tx.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1,$2,'tenant_admin')`, [B, SEED.users.patientB.id]),
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      db.withTenant({ tenantId: B, userId: SEED.users.patientB.id }, (tx) =>
        tx.query(`INSERT INTO app.memberships (tenant_id, user_id, role) VALUES ($1,$2,'patient')`, [B, SEED.users.adminB.id]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('context is transaction-local: a reused pooled connection carries no tenant', async () => {
    await db.withTenant({ tenantId: A, userId: SEED.users.patientA.id }, (tx) => tx.query('SELECT 1'));
    const after = await db.withoutTenant((tx) =>
      tx.query(`SELECT current_setting('app.tenant_id', true) t, current_setting('app.user_id', true) u, pg_backend_pid() pid`),
    );
    expect(after.rows[0].t ?? '').toBe('');
    expect(after.rows[0].u ?? '').toBe('');
    const n = await db.withoutTenant((tx) => tx.query('SELECT count(*)::int n FROM app.tenants'));
    expect(n.rows[0].n).toBe(0);
  });

  it('context does not survive a rolled-back transaction either', async () => {
    await expect(
      db.withTenant({ tenantId: A }, async (tx) => {
        await tx.query('SELECT 1');
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const n = await db.withoutTenant((tx) => tx.query('SELECT count(*)::int n FROM app.tenant_domains'));
    expect(n.rows[0].n).toBe(0);
  });

  it('host resolution exposes only verified domains and no enumeration surface', async () => {
    const ok = await db.withoutTenant((tx) => tx.query('SELECT * FROM app.resolve_tenant_by_host($1)', ['HOSPITALIA.localhost']));
    expect(ok.rows).toEqual([{ tenant_id: A, tenant_status: 'active', surface: 'patient' }]);
    const adminHost = await db.withoutTenant((tx) => tx.query('SELECT surface FROM app.resolve_tenant_by_host($1)', [SEED.tenantA.adminHost]));
    expect(adminHost.rows).toEqual([{ surface: 'admin' }]);
    const pending = await db.withoutTenant((tx) => tx.query('SELECT * FROM app.resolve_tenant_by_host($1)', [SEED.tenantA.pendingHost]));
    expect(pending.rowCount).toBe(0);
    const wildcard = await db.withoutTenant((tx) => tx.query('SELECT * FROM app.resolve_tenant_by_host($1)', ['%']));
    expect(wildcard.rowCount).toBe(0);
  });
});

describe('worker identity separation (R-20)', () => {
  it('request role cannot call worker functions or read the outbox', async () => {
    for (const sql of [
      'SELECT * FROM app.claim_outbox(1, 30)',
      'SELECT app.expire_stale_holds_all()',
      "SELECT * FROM app.booking_state('00000000-0000-4000-8000-000000000000')",
      'SELECT count(*) FROM app.outbox_events',
    ]) {
      await expect(db.withTenant({ tenantId: A }, (tx) => tx.query(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it('request-path hold expiry refuses to run without tenant context', async () => {
    await expect(db.withoutTenant((tx) => tx.query('SELECT app.expire_stale_holds()'))).rejects.toThrow(/tenant context required/);
    const ok = await db.withTenant({ tenantId: A }, (tx) => tx.query('SELECT app.expire_stale_holds() AS n'));
    expect(typeof ok.rows[0].n).toBe('number');
  });

  it('worker role cannot bypass RLS nor read clinical or booking tables directly', async () => {
    const w = new Database(testEnv().workerUrl, 1);
    try {
      const r = await w.withoutTenant((tx) => tx.query(`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`));
      expect(r.rows[0]).toEqual({ rolbypassrls: false, rolsuper: false });
      for (const t of ['patients', 'bookings', 'sessions', 'consents']) {
        // eslint-disable-next-line no-restricted-syntax
        await expect(w.withTenant({ tenantId: A }, (tx) => tx.query(`SELECT 1 FROM app.${pg.escapeIdentifier(t)} LIMIT 1`))).rejects.toThrow(/permission denied/);
      }
      const n = await w.withoutTenant((tx) => tx.query('SELECT count(*)::int AS n FROM app.outbox_events'));
      expect(n.rows[0].n).toBe(0); // no tenant context => RLS hides every row
    } finally {
      await w.close();
    }
  });
});
