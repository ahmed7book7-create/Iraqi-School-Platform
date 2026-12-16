import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import { createHardenedApp } from '../integration-hardening-poc/src/app.ts';
import { buildProductionDatabaseConfig } from '../integration-hardening-poc/src/config/databaseConfig.ts';
import { extractPgErrorCode } from '../integration-hardening-poc/src/db/postgres.ts';
import {
  provisionAndSeedHardenedTestDb,
  TEST_PASSWORDS,
} from '../integration-hardening-poc/tests/testDbHelper.ts';

type Pool = Awaited<ReturnType<typeof provisionAndSeedHardenedTestDb>>['adminPool'];

let adminPool: Pool;
let runtimePool: Pool;
let server: Server;
let baseUrl = '';
let currentNow = Date.UTC(2026, 11, 13, 12, 0, 0);
const SESSION_TTL_MS = 60 * 60 * 1000;

async function httpReq(
  reqPath: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
): Promise<{ status: number; headers: Headers; json: Record<string, any> }> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${baseUrl}${reqPath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, headers: res.headers, json };
}

async function login(email: string, password: string): Promise<string> {
  const res = await httpReq('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Expected login 200 for ${email}, got ${res.status}`);
  return res.json.token as string;
}

before(async () => {
  const provisioned = await provisionAndSeedHardenedTestDb();
  adminPool = provisioned.adminPool;
  runtimePool = provisioned.runtimePool;
  await provisioned.singleConnPool.end();

  const app = createHardenedApp({
    pool: runtimePool,
    sessionTtlMs: SESSION_TTL_MS,
    nowFn: () => currentNow,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
      maxEmailFailures: 5,
      maxIpFailures: 100,
    },
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await runtimePool.end();
  await adminPool.end();
});

test('Audit A (Email & Multi-School): single email cannot exist in two schools and cross-school membership is unreachable by login/verify', async () => {
  // Cannot create second user row in School Beta with same email as alpha-teacher
  await assert.rejects(
    async () => {
      await adminPool.query(
        `INSERT INTO public.users (id, institution_id, email, full_name, password_hash)
         VALUES ('usr-beta-dup', 'inst-beta', 'alpha-teacher@int-poc.test', 'معلم مشترك', 'scrypt$16384$8$1$aa$bb')`,
      );
    },
    (err: unknown) => extractPgErrorCode(err) === '23505',
  );

  // Even if an admin inserts a second membership row linking usr-alpha-teacher to inst-beta,
  // auth_lookup_user_for_login joins on m.institution_id = u.institution_id, so login still binds ONLY to inst-alpha
  await adminPool.query(
    `INSERT INTO public.memberships (id, institution_id, user_id, role)
     VALUES ('mem-cross-test', 'inst-beta', 'usr-alpha-teacher', 'school_admin')`,
  );
  try {
    const lookup = await adminPool.query<{ institution_id: string; role: string }>(
      "SELECT institution_id, role FROM public.auth_lookup_user_for_login('alpha-teacher@int-poc.test')",
    );
    assert.equal(lookup.rows.length, 1);
    assert.equal(lookup.rows[0].institution_id, 'inst-alpha');
    assert.equal(lookup.rows[0].role, 'teacher');
  } finally {
    await adminPool.query("DELETE FROM public.memberships WHERE id = 'mem-cross-test'");
  }
});

test('Audit B (Role Isolation & RLS): school_app_runtime cannot SET ROLE pgadmin, disable row_security, or read unscoped rows', async () => {
  const client = await runtimePool.connect();
  try {
    await assert.rejects(
      async () => {
        await client.query('SET ROLE pgadmin');
      },
      (err: unknown) => extractPgErrorCode(err) === '42501',
    );
    await client.query('BEGIN');
    await client.query('SET LOCAL row_security = off');
    await assert.rejects(
      async () => {
        await client.query('SELECT count(*)::int AS cnt FROM public.students');
      },
      (err: unknown) => extractPgErrorCode(err) === '42501',
    );
    await client.query('ROLLBACK');
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
});

test('Audit C (Rate Limiting Concurrency): measures concurrent SQL updates and concurrent HTTP /auth/login TOCTOU window honestly', async () => {
  // 1) Direct DB atomic serialization via app_record_login_failure under 10 concurrent calls
  const dbKey = 'email:concurrent-sql-probe@outside.test';
  await adminPool.query('DELETE FROM public.app_login_rate_limits WHERE rate_key = $1', [dbKey]);

  const nowIso = new Date(currentNow).toISOString();
  const sqlResults = await Promise.all(
    Array.from({ length: 10 }, () =>
      runtimePool.query<{ is_locked: boolean; failure_count: number }>(
        'SELECT is_locked, failure_count FROM public.app_record_login_failure($1, $2::timestamptz, $3::bigint, $4::integer, $5::bigint)',
        [dbKey, nowIso, 15 * 60 * 1000, 5, 15 * 60 * 1000],
      ),
    ),
  );
  const finalDbRow = await adminPool.query<{ failure_count: number; locked_until: Date | null }>(
    'SELECT failure_count, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
    [dbKey],
  );
  assert.equal(finalDbRow.rows[0].failure_count, 5, 'Concurrent SQL updates serialize cleanly and cap at max_attempts=5 once locked');
  assert.ok(finalDbRow.rows[0].locked_until !== null);
  const lockedResponsesInSql = sqlResults.filter(
    (r: { rows: Array<{ is_locked: boolean; failure_count: number }> }) => r.rows[0].is_locked,
  ).length;
  assert.equal(lockedResponsesInSql, 6, 'Attempts 5..10 in serialized SQL return is_locked=true');

  // 2) Concurrent HTTP POST /api/auth/login burst (10 parallel wrong passwords from 0 failures)
  const burstEmail = 'concurrent-http-burst@outside.test';
  await adminPool.query('DELETE FROM public.app_login_rate_limits WHERE rate_key = $1', [`email:${burstEmail}`]);

  const burstStatuses = await Promise.all(
    Array.from({ length: 10 }, (_, idx) =>
      httpReq('/api/auth/login', {
        method: 'POST',
        body: { email: burstEmail, password: `WrongBurst#${idx}` },
      }).then((r) => r.status),
    ),
  );

  // Immediately following the burst, attempt #11 MUST return 429
  const postBurstStatus = (
    await httpReq('/api/auth/login', {
      method: 'POST',
      body: { email: burstEmail, password: 'WrongBurst#11' },
    })
  ).status;

  const count401 = burstStatuses.filter((s) => s === 401).length;
  const count429 = burstStatuses.filter((s) => s === 429).length;
  console.log(`[AUDIT_CONCURRENT_HTTP_BURST] statuses=${JSON.stringify(burstStatuses)} count401=${count401} count429=${count429} postBurst=${postBurstStatus}`);

  assert.equal(postBurstStatus, 429, 'Post-burst request must be blocked with 429');
  assert.ok(count401 >= 5, 'At least 5 attempts pass before lock is persisted');
});

test('Audit D (Sessions, Revocation, Expiration, Membership Removal, and Role Change)', async () => {
  // 1) Revoked session rejected (401)
  const logoutToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
  assert.equal((await httpReq('/api/students', { token: logoutToken })).status, 200);
  assert.equal((await httpReq('/api/auth/logout', { method: 'POST', token: logoutToken })).status, 200);
  assert.equal((await httpReq('/api/students', { token: logoutToken })).status, 401);

  // 2) Expired session rejected (401) + SESSION_EXPIRED audit logged
  const expToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin);
  assert.equal((await httpReq('/api/students', { token: expToken })).status, 200);
  currentNow += SESSION_TTL_MS + 1000;
  assert.equal((await httpReq('/api/students', { token: expToken })).status, 401);

  const expLogs = await adminPool.query<{ cnt: number }>(
    "SELECT count(*)::int AS cnt FROM public.audit_logs WHERE institution_id = 'inst-beta' AND action = 'SESSION_EXPIRED'",
  );
  assert.ok(expLogs.rows[0].cnt >= 1);

  // 3) Role downgrade on existing active session takes effect immediately (without re-login!)
  const activeAdminToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
  assert.equal((await httpReq('/api/audit-logs', { token: activeAdminToken })).status, 200);

  await adminPool.query("UPDATE public.memberships SET role = 'teacher' WHERE id = 'mem-1'");
  try {
    const afterDowngradeAudit = await httpReq('/api/audit-logs', { token: activeAdminToken });
    assert.equal(afterDowngradeAudit.status, 403, 'Existing token immediately loses admin access when membership role is downgraded');
    const afterDowngradeCreate = await httpReq('/api/students', {
      method: 'POST',
      token: activeAdminToken,
      body: { studentNumber: 'DWN-1', fullName: 'ممنوع بعد التخفيض', grade: 'الأول', section: 'أ' },
    });
    assert.equal(afterDowngradeCreate.status, 403);
  } finally {
    await adminPool.query("UPDATE public.memberships SET role = 'school_admin' WHERE id = 'mem-1'");
  }

  // 4) Membership deletion on existing active session immediately invalidates token (401)
  await adminPool.query("DELETE FROM public.memberships WHERE id = 'mem-1'");
  try {
    const afterDelete = await httpReq('/api/students', { token: activeAdminToken });
    assert.equal(afterDelete.status, 401);
  } finally {
    await adminPool.query(
      "INSERT INTO public.memberships (id, institution_id, user_id, role) VALUES ('mem-1', 'inst-alpha', 'usr-alpha-admin', 'school_admin')",
    );
  }
});

test('Audit E (Security Audit Logs Privileges & Content + TLS Config Matrix)', async () => {
  // Confirm school_app_runtime has INSERT only and NO SELECT/UPDATE/DELETE on app_security_audit_logs
  const privs = await adminPool.query<{
    can_select: boolean;
    can_insert: boolean;
    can_update: boolean;
    can_delete: boolean;
  }>(`
    SELECT
      has_table_privilege('school_app_runtime', 'public.app_security_audit_logs', 'SELECT') AS can_select,
      has_table_privilege('school_app_runtime', 'public.app_security_audit_logs', 'INSERT') AS can_insert,
      has_table_privilege('school_app_runtime', 'public.app_security_audit_logs', 'UPDATE') AS can_update,
      has_table_privilege('school_app_runtime', 'public.app_security_audit_logs', 'DELETE') AS can_delete
  `);
  assert.deepEqual(privs.rows[0], {
    can_select: false,
    can_insert: true,
    can_update: false,
    can_delete: false,
  });

  // Verify UPDATE fails with 42501 for school_app_runtime
  await assert.rejects(
    async () => {
      await runtimePool.query("UPDATE public.app_security_audit_logs SET details = 'tampered'");
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );

  // Verify no sensitive password/token strings stored in app_security_audit_logs
  const secRows = await adminPool.query<{
    attempted_email_masked: string;
    details: string;
  }>('SELECT attempted_email_masked, details FROM public.app_security_audit_logs');
  for (const row of secRows.rows) {
    assert.equal(row.details.includes('WrongBurst'), false);
    assert.ok(row.attempted_email_masked.includes('***@'));
  }

  // Verify all insecure TLS flags are rejected by buildProductionDatabaseConfig
  for (const badEnv of [
    { PGSSLMODE: 'disable' },
    { PGSSLMODE: 'allow' },
    { PGSSLMODE: 'prefer' },
    { PG_SSL: 'false' },
    { DB_DISABLE_SSL: 'true' },
  ]) {
    assert.throws(() =>
      buildProductionDatabaseConfig({
        PGHOST: 'pg.prod.internal',
        PGDATABASE: 'schools_prod',
        PG_APP_USER: 'school_app_runtime',
        PG_APP_PASSWORD: 'prod-secret-value',
        ...badEnv,
      }),
    );
  }
});
