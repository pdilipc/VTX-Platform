/**
 * Database access. PostgreSQL in deployment (DATABASE_URL); PGlite, which is
 * PostgreSQL compiled to WebAssembly, for tests and local development. Both run the same SQL.
 */
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { SCHEMA } from "./schema.js";

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** No argument: in memory. */
export const openPglite = async (dataDir?: string): Promise<Db> => wrapPglite(await PGlite.create(dataDir));

export async function wrapPglite(lite: PGlite): Promise<Db> {
  await lite.exec(SCHEMA);
  return {
    query: async <T>(sql: string, params: unknown[] = []) => (await lite.query<T>(sql, params)).rows,
    tx: async (fn) => {
      const out = await lite.transaction((t) =>
        fn({ query: async <T>(sql: string, params: unknown[] = []) => (await t.query<T>(sql, params)).rows }));
      // PGlite 0.6.4 does not write a commit to browser storage by itself, so a page refresh would lose it.
      await lite.syncToFs();
      return out as never;
    },
    close: () => lite.close(),
  };
}

export async function openPostgres(connectionString: string): Promise<Db> {
  const pool = new pg.Pool({ connectionString });
  const wrap = (c: pg.Pool | pg.PoolClient): Queryable => ({
    query: async <T>(sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows as T[],
  });
  const tx = async <T>(fn: (q: Queryable) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const out = await fn(wrap(client));
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  };
  // One instance at a time creates the schema.
  await tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(860001)");
    await q.query(SCHEMA);
  });
  return { ...wrap(pool), tx, close: () => pool.end() };
}
