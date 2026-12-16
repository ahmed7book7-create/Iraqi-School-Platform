import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../../../postgres-poc/src/db/schema.ts';
import type { LoginLookupResult, Role, SessionVerificationResult } from '../types.ts';

export type TenantDb = NodePgDatabase<typeof schema>;

export interface RuntimePoolConfig {
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  database?: string;
  max?: number;
}

/**
 * ينشئ Pool للتطبيق يعمل حصراً بدور PostgreSQL محدود الصلاحيات (app_runtime)
 * الخاضع لسياسات Row-Level Security، ولا يستخدم دور المالك أبداً في طلبات المستخدمين.
 */
export function createRuntimePool(config: RuntimePoolConfig = {}): Pool {
  return new Pool({
    host: config.host ?? process.env.PGHOST ?? '127.0.0.1',
    port: config.port ?? Number(process.env.PGPORT ?? 5432),
    user: config.user ?? process.env.PG_APP_USER ?? 'app_runtime',
    password: config.password ?? process.env.PG_APP_PASSWORD ?? 'AppRuntimeTest#2026',
    database: config.database ?? process.env.PGDATABASE ?? 'school_platform_test',
    max: config.max ?? 16,
    connectionTimeoutMillis: 10000,
    ssl: false,
  });
}

/**
 * ينفذ جميع عمليات المؤسسة داخل معاملة PostgreSQL واحدة:
 * 1) يبدأ المعاملة (BEGIN)
 * 2) يضبط متغير السياق محلياً للمعاملة فقط via set_config(..., true)
 * 3) ينفذ استعلامات Drizzle المعزولة بـ RLS
 * 4) يلتزم أو يتراجع ثم يعيد ضبط السياق قبل تحرير الاتصال إلى pg.Pool
 */
export async function withTenantContext<T>(
  pool: Pool,
  institutionId: string,
  fn: (tx: TenantDb, backendPid: number) => Promise<T>,
): Promise<T> {
  if (!institutionId || !institutionId.trim()) {
    throw new Error('Missing verified institutionId for tenant transaction');
  }

  const client = await pool.connect();
  let committedOrRolledBack = false;
  try {
    await client.query('BEGIN');
    const meta = await client.query<{ pid: number }>(
      "SELECT pg_backend_pid() AS pid, set_config('app.current_institution_id', $1, true)",
      [institutionId],
    );
    const backendPid = meta.rows[0]?.pid ?? -1;
    const txDb = drizzle(client, { schema });
    const result = await fn(txDb, backendPid);
    await client.query('COMMIT');
    committedOrRolledBack = true;
    return result;
  } catch (error) {
    if (!committedOrRolledBack) {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    throw error;
  } finally {
    await client.query('RESET app.current_institution_id').catch(() => undefined);
    client.release();
  }
}

export async function lookupLoginByEmail(
  pool: Pool,
  email: string,
): Promise<LoginLookupResult | null> {
  const result = await pool.query<{
    user_id: string;
    institution_id: string;
    email: string;
    full_name: string;
    password_hash: string;
    role: string;
  }>('SELECT * FROM public.auth_lookup_user_for_login($1)', [email]);

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  if (row.role !== 'school_admin' && row.role !== 'teacher') {
    return null;
  }

  return {
    userId: row.user_id,
    institutionId: row.institution_id,
    email: row.email,
    fullName: row.full_name,
    passwordHash: row.password_hash,
    role: row.role as Role,
  };
}

export async function verifySessionTokenInDb(
  pool: Pool,
  tokenHash: string,
): Promise<SessionVerificationResult | null> {
  const result = await pool.query<{
    token_hash: string;
    user_id: string;
    institution_id: string;
    email: string;
    full_name: string;
    role: string;
    expires_at: Date;
    revoked_at: Date | null;
  }>('SELECT * FROM public.auth_verify_session_token($1)', [tokenHash]);

  const row = result.rows[0];
  if (!row) {
    return null;
  }

  if (row.role !== 'school_admin' && row.role !== 'teacher') {
    return null;
  }

  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    institutionId: row.institution_id,
    email: row.email,
    fullName: row.full_name,
    role: row.role as Role,
    expiresAt: new Date(row.expires_at),
    revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
  };
}

export function extractPgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const errObj = error as { code?: unknown; cause?: { code?: unknown } };
  if (typeof errObj.code === 'string') {
    return errObj.code;
  }
  if (typeof errObj.cause?.code === 'string') {
    return errObj.cause.code;
  }
  return undefined;
}
