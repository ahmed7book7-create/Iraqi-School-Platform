import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

export type AppDb = NodePgDatabase<typeof schema>;

export function createAdminPool(database = process.env.PGDATABASE ?? 'school_platform_test'): Pool {
  return new Pool({
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'pgadmin',
    password: process.env.PGPASSWORD ?? 'pgadmin',
    database,
    max: 5,
    ssl: false,
  });
}

export function createRuntimePool(database = process.env.PGDATABASE ?? 'school_platform_test'): Pool {
  return new Pool({
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PG_APP_USER ?? 'app_runtime',
    password: process.env.PG_APP_PASSWORD ?? 'AppRuntimeTest#2026',
    database,
    max: 16,
    ssl: false,
  });
}

/**
 * ينفّذ الاستعلامات داخل معاملة PostgreSQL مع تعيين سياق المؤسسة محلياً للمعاملة فقط (set_config(..., true)).
 */
export async function withTenantContext<T>(
  pool: Pool,
  institutionId: string | null,
  fn: (tx: AppDb) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (institutionId !== null) {
      await client.query("SELECT set_config('app.current_institution_id', $1, true)", [
        institutionId,
      ]);
    } else {
      await client.query("SELECT set_config('app.current_institution_id', '', true)");
    }
    const txDb = drizzle(client, { schema });
    const result = await fn(txDb);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function runRawQueryWithTenantContext<T = Record<string, unknown>>(
  pool: Pool,
  institutionId: string | null,
  callback: (txDb: AppDb) => Promise<T>,
): Promise<T> {
  return withTenantContext(pool, institutionId, callback);
}

export { sql };
