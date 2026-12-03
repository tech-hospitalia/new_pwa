import pg from 'pg';

export interface TenantContext {
  tenantId: string;
  userId?: string | undefined;
}

export type Tx = pg.PoolClient;

/**
 * Runtime database access as `hl_app` (NOBYPASSRLS). Every tenant query runs inside withTenant(), which sets
 * transaction-local settings so context can never leak to the next user of a pooled connection.
 */
export class Database {
  readonly pool: pg.Pool;

  constructor(connectionString: string, max = 10) {
    this.pool = new pg.Pool({ connectionString, max, statement_timeout: 5000, idle_in_transaction_session_timeout: 10000 });
  }

  async withTenant<T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!ctx.tenantId) throw new Error('tenant context required');
    return this.tx(async (tx) => {
      await tx.query(`SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`, [
        ctx.tenantId,
        ctx.userId ?? '',
      ]);
      return fn(tx);
    });
  }

  /** Platform-scope transaction with no tenant context: RLS yields no tenant rows. Used for host resolution and platform audit. */
  async withoutTenant<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.tx(fn);
  }

  /** Adds the authenticated user to the current transaction's context (after session lookup). */
  static async setUser(tx: Tx, userId: string): Promise<void> {
    await tx.query(`SELECT set_config('app.user_id', $1, true)`, [userId]);
  }

  private async tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
