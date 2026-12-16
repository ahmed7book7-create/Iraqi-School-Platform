import crypto from 'node:crypto';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import {
  buildLocalTestDatabaseConfig,
  buildProductionDatabaseConfig,
} from '../config/databaseConfig.ts';
import { hashEmailForSecurityLog, maskEmailForSecurityLog } from '../security/session.ts';
import type {
  AppSecurityEventType,
  LoginLookupResult,
  Role,
  SessionVerificationResult,
} from '../types.ts';
import * as schema from './schema.ts';

export type TenantDb = NodePgDatabase<typeof schema>;

export function createProductionRuntimePool(
  env: NodeJS.ProcessEnv = process.env,
  overrides: { max?: number } = {},
): Pool {
  const poolConfig: PoolConfig = buildProductionDatabaseConfig(env, overrides);
  return new Pool(poolConfig);
}

export function createLocalTestRuntimePool(
  env: NodeJS.ProcessEnv = process.env,
  overrides: { max?: number } = {},
): Pool {
  const poolConfig: PoolConfig = buildLocalTestDatabaseConfig(env, overrides);
  return new Pool(poolConfig);
}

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
      "SELECT pg_backend_pid() AS pid, pg_catalog.set_config('app.current_institution_id', $1, true)",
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
    password_hash: string;
    role: string;
  }>('SELECT * FROM public.auth_lookup_user_for_login($1)', [email]);

  if (result.rows.length > 1) {
    throw new Error('Ambiguous email identity matched more than one account');
  }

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
    passwordHash: row.password_hash,
    role: row.role as Role,
  };
}

export async function verifySessionTokenInDb(
  pool: Pool,
  tokenHash: string,
): Promise<SessionVerificationResult | null> {
  const result = await pool.query<{
    user_id: string;
    institution_id: string;
    email: string;
    full_name: string;
    role: string;
    expires_at: Date;
    revoked_at: Date | null;
  }>('SELECT * FROM public.auth_verify_session_token($1)', [tokenHash]);

  if (result.rows.length > 1) {
    throw new Error('Ambiguous session token matched multiple rows');
  }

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
    role: row.role as Role,
    expiresAt: new Date(row.expires_at),
    revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
  };
}

export interface AtomicLoginAttemptDecision {
  allowed: boolean;
  reservationId: string | null;
  retryAfterSeconds: number;
  blockedBy: 'none' | 'email' | 'ip' | 'email_and_ip';
  emailCount: number;
  ipCount: number;
}

export async function consumeLoginAttempt(
  pool: Pool,
  input: {
    emailKey: string;
    ipKey: string;
    nowMs: number;
    windowMs: number;
    maxEmailAttempts: number;
    maxIpAttempts: number;
    lockoutMs: number;
    reservationId?: string;
  },
): Promise<AtomicLoginAttemptDecision> {
  const result = await pool.query<{
    allowed: boolean;
    reservation_id: string | null;
    retry_after_seconds: number;
    blocked_by: string;
    email_count: number;
    ip_count: number;
  }>(
    'SELECT * FROM public.app_consume_login_attempt($1, $2, $3::timestamptz, $4::bigint, $5::integer, $6::integer, $7::bigint, $8)',
    [
      input.emailKey,
      input.ipKey,
      new Date(input.nowMs).toISOString(),
      input.windowMs,
      input.maxEmailAttempts,
      input.maxIpAttempts,
      input.lockoutMs,
      input.reservationId ?? null,
    ],
  );

  if (result.rows.length !== 1) {
    throw new Error('Atomic rate limiter returned unexpected row count');
  }

  const row = result.rows[0];
  const blockedBy =
    row.blocked_by === 'email' ||
    row.blocked_by === 'ip' ||
    row.blocked_by === 'email_and_ip'
      ? row.blocked_by
      : 'none';

  return {
    allowed: Boolean(row.allowed),
    reservationId: row.reservation_id ?? null,
    retryAfterSeconds: Number(row.retry_after_seconds ?? 0),
    blockedBy,
    emailCount: Number(row.email_count ?? 0),
    ipCount: Number(row.ip_count ?? 0),
  };
}

export async function finalizeLoginFailure(
  pool: Pool,
  input: {
    reservationId: string;
    nowMs: number;
    windowMs: number;
    maxEmailAttempts: number;
    maxIpAttempts: number;
    lockoutMs: number;
  },
): Promise<{
  applied: boolean;
  reservationStatus: string;
  emailFailures: number;
  ipFailures: number;
}> {
  const result = await pool.query<{
    applied: boolean;
    reservation_status: string;
    email_failures: number;
    ip_failures: number;
  }>(
    'SELECT * FROM public.app_complete_login_failure($1, $2::timestamptz, $3::bigint, $4::integer, $5::integer, $6::bigint)',
    [
      input.reservationId,
      new Date(input.nowMs).toISOString(),
      input.windowMs,
      input.maxEmailAttempts,
      input.maxIpAttempts,
      input.lockoutMs,
    ],
  );

  if (result.rows.length !== 1) {
    throw new Error('Login failure finalizer returned unexpected row count');
  }

  const row = result.rows[0];
  return {
    applied: Boolean(row.applied),
    reservationStatus: String(row.reservation_status ?? 'missing'),
    emailFailures: Number(row.email_failures ?? 0),
    ipFailures: Number(row.ip_failures ?? 0),
  };
}

export async function releaseLoginSuccess(
  pool: Pool,
  reservationId: string,
  nowMs: number,
): Promise<{ released: boolean; reservationStatus: string }> {
  const result = await pool.query<{
    released: boolean;
    reservation_status: string;
  }>(
    'SELECT * FROM public.app_release_login_success($1, $2::timestamptz)',
    [reservationId, new Date(nowMs).toISOString()],
  );

  if (result.rows.length !== 1) {
    throw new Error('Login success releaser returned unexpected row count');
  }

  const row = result.rows[0];
  return {
    released: Boolean(row.released),
    reservationStatus: String(row.reservation_status ?? 'missing'),
  };
}

export async function clearLoginRateLimit(pool: Pool, rateKey: string): Promise<void> {
  await pool.query('SELECT public.app_clear_login_failures($1)', [rateKey]);
}

export async function recordAppSecurityEvent(
  pool: Pool,
  input: {
    eventType: AppSecurityEventType;
    normalizedEmail: string;
    clientIp: string;
    details: string;
  },
): Promise<void> {
  const db = drizzle(pool, { schema });
  await db.insert(schema.appSecurityAuditLogs).values({
    id: `sec-${crypto.randomUUID().slice(0, 12)}`,
    eventType: input.eventType,
    attemptedEmailMasked: maskEmailForSecurityLog(input.normalizedEmail),
    attemptedEmailSha256: hashEmailForSecurityLog(input.normalizedEmail),
    clientIp: input.clientIp,
    outcome: 'DENIED',
    details: input.details,
  });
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
