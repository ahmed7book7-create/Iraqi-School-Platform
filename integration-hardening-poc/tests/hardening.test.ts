import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import { createHardenedApp } from '../src/app.ts';
import {
  buildLocalTestDatabaseConfig,
  buildProductionDatabaseConfig,
} from '../src/config/databaseConfig.ts';
import { extractPgErrorCode, withTenantContext } from '../src/db/postgres.ts';
import * as schema from '../src/db/schema.ts';
import { hashPassword } from '../src/security/password.ts';
import { provisionAndSeedHardenedTestDb, TEST_PASSWORDS } from './testDbHelper.ts';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const hardeningRoot = path.resolve(currentDir, '..');

let currentNow = Date.UTC(2026, 11, 13, 10, 0, 0);
const SESSION_TTL_MS = 60 * 60 * 1000;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LOCKOUT_MS = 15 * 60 * 1000;

let adminPool: Pool;
let runtimePool: Pool;
let singleConnPool: Pool;
let server: Server;
let singleConnServer: Server;
let baseUrl = '';
let singleConnBaseUrl = '';

async function httpReq(
  targetUrl: string,
  reqPath: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; headers: Headers; json: Record<string, any> }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${targetUrl}${reqPath}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, headers: res.headers, json };
}

async function login(email: string, password: string, url = baseUrl): Promise<string> {
  const res = await httpReq(url, '/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.json)}`);
  return res.json.token as string;
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.sql')) {
      out.push(full);
    }
  }
  return out;
}

before(async () => {
  const provisioned = await provisionAndSeedHardenedTestDb();
  adminPool = provisioned.adminPool;
  runtimePool = provisioned.runtimePool;
  singleConnPool = provisioned.singleConnPool;

  const app = createHardenedApp({
    pool: runtimePool,
    sessionTtlMs: SESSION_TTL_MS,
    nowFn: () => currentNow,
    rateLimit: {
      windowMs: RATE_WINDOW_MS,
      lockoutMs: RATE_LOCKOUT_MS,
      maxEmailFailures: 5,
      maxIpFailures: 100, // Keep high for IP so other tests on 127.0.0.1 test email lockout cleanly, then explicitly test IP limit too
    },
  });

  const singleApp = createHardenedApp({
    pool: singleConnPool,
    sessionTtlMs: SESSION_TTL_MS,
    nowFn: () => currentNow,
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  await new Promise<void>((resolve) => {
    singleConnServer = singleApp.listen(0, '127.0.0.1', () => {
      const addr = singleConnServer.address() as AddressInfo;
      singleConnBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await new Promise<void>((resolve, reject) => {
    singleConnServer.close((err) => (err ? reject(err) : resolve()));
  });
  await runtimePool.end();
  await singleConnPool.end();
  await adminPool.end();
});

test('1. DB Secrets & TLS: removes hardcoded test password, enforces explicit env vars and TLS cert verification in production', () => {
  // Verify zero occurrences of hardcoded test password inside integration-hardening-poc source & SQL
  const files = collectSourceFiles(hardeningRoot);
  const forbiddenLiteral = ['AppRuntimeTest', '#2026'].join('');
  for (const file of files) {
    if (file.endsWith('hardening.test.ts')) continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      content.includes(forbiddenLiteral),
      false,
      `Forbidden hardcoded password literal found in ${file}`,
    );
  }

  // Production config rejects missing env vars
  assert.throws(
    () => buildProductionDatabaseConfig({}),
    /Missing required database environment variable: PGHOST/,
  );

  // Production config rejects ssl disable flags
  assert.throws(
    () =>
      buildProductionDatabaseConfig({
        PGHOST: 'db.prod.example.com',
        PGDATABASE: 'schools_prod',
        PG_APP_USER: 'school_app_runtime',
        PG_APP_PASSWORD: 'strong-secret-value',
        PGSSLMODE: 'disable',
      }),
    /forbids disabling TLS/,
  );

  assert.throws(
    () =>
      buildProductionDatabaseConfig({
        DATABASE_URL: 'postgres://user:pass@db.prod.example.com:5432/schools?sslmode=disable',
      }),
    /forbids sslmode=disable/,
  );

  // Valid production config enforces TLS with rejectUnauthorized: true
  const prodConfig = buildProductionDatabaseConfig({
    PGHOST: 'db.prod.example.com',
    PGPORT: '5432',
    PGDATABASE: 'schools_prod',
    PG_APP_USER: 'school_app_runtime',
    PG_APP_PASSWORD: 'strong-secret-value',
    PG_SSL_CA_PEM: '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
  });
  assert.deepEqual(prodConfig.ssl, {
    rejectUnauthorized: true,
    ca: '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
  });

  // Local test config cannot run in NODE_ENV=production or against remote hosts
  assert.throws(
    () =>
      buildLocalTestDatabaseConfig({
        NODE_ENV: 'production',
        TEST_PG_HOST: '127.0.0.1',
        TEST_PG_PORT: '5432',
        TEST_PG_DATABASE: 'school_platform_hardened',
        TEST_PG_APP_USER: 'school_app_runtime',
        TEST_PG_APP_PASSWORD: 'secret',
      }),
    /cannot be used when NODE_ENV=production/,
  );

  assert.throws(
    () =>
      buildLocalTestDatabaseConfig({
        NODE_ENV: 'test',
        TEST_PG_HOST: 'db.remote.internal',
        TEST_PG_PORT: '5432',
        TEST_PG_DATABASE: 'school_platform_hardened',
        TEST_PG_APP_USER: 'school_app_runtime',
        TEST_PG_APP_PASSWORD: 'secret',
      }),
    /restricted to loopback hosts/,
  );
});

test('2. SECURITY DEFINER audit: verifies pgadmin owner, PUBLIC revoked, empty search_path, minimal columns, and runtime tamper blocks', async () => {
  const fnAudit = await adminPool.query<{
    proname: string;
    owner: string;
    prosecdef: boolean;
    proconfig: string[];
    result_type: string;
    public_exec: boolean;
    runtime_exec: boolean;
  }>(`
    SELECT p.proname,
           pg_get_userbyid(p.proowner) AS owner,
           p.prosecdef,
           p.proconfig,
           pg_get_function_result(p.oid) AS result_type,
           has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
           has_function_privilege('school_app_runtime', p.oid, 'EXECUTE') AS runtime_exec
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('auth_lookup_user_for_login', 'auth_verify_session_token')
    ORDER BY p.proname
  `);

  assert.equal(fnAudit.rows.length, 2);
  const lookupFn = fnAudit.rows.find((r) => r.proname === 'auth_lookup_user_for_login')!;
  const verifyFn = fnAudit.rows.find((r) => r.proname === 'auth_verify_session_token')!;

  for (const fn of [lookupFn, verifyFn]) {
    assert.equal(fn.owner, 'pgadmin');
    assert.equal(fn.prosecdef, true);
    assert.deepEqual(fn.proconfig, ['search_path=""']);
    assert.equal(fn.public_exec, false);
    assert.equal(fn.runtime_exec, true);
  }

  // Minimal data check: login lookup does NOT expose full_name or created_at; session verify does NOT expose password_hash
  assert.equal(
    lookupFn.result_type,
    'TABLE(user_id text, institution_id text, email text, password_hash text, role text)',
  );
  assert.equal(verifyFn.result_type.includes('password_hash'), false);
  assert.equal(verifyFn.result_type.includes('token_hash'), false);

  // Verify schema CREATE & database TEMP privileges are revoked from PUBLIC and school_app_runtime
  const privAudit = await adminPool.query<{
    public_schema_create: boolean;
    runtime_schema_create: boolean;
    public_db_temp: boolean;
    runtime_db_temp: boolean;
  }>(`
    SELECT has_schema_privilege('public', 'public', 'CREATE') AS public_schema_create,
           has_schema_privilege('school_app_runtime', 'public', 'CREATE') AS runtime_schema_create,
           has_database_privilege('public', current_database(), 'TEMP') AS public_db_temp,
           has_database_privilege('school_app_runtime', current_database(), 'TEMP') AS runtime_db_temp
  `);
  assert.deepEqual(privAudit.rows[0], {
    public_schema_create: false,
    runtime_schema_create: false,
    public_db_temp: false,
    runtime_db_temp: false,
  });

  // Negative capability checks directly using school_app_runtime
  await assert.rejects(
    async () => {
      await runtimePool.query('ALTER FUNCTION public.auth_lookup_user_for_login(text) SECURITY INVOKER');
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );
  await assert.rejects(
    async () => {
      await runtimePool.query('CREATE TABLE public.hijack_users (id text)');
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );
  await assert.rejects(
    async () => {
      await runtimePool.query('CREATE TEMP TABLE hijack_temp (id text)');
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );
});

test('3. Email Uniqueness & Identity: prevents case/whitespace duplicates and normalizes login unambiguously', async () => {
  // Attempt inserting mixed-case duplicate of alpha-admin@int-poc.test directly into users
  await assert.rejects(
    async () => {
      await adminPool.query(
        `INSERT INTO public.users (id, institution_id, email, full_name, password_hash)
         VALUES ('usr-dup-case', 'inst-beta', 'ALPHA-ADMIN@int-poc.test', 'مكرر', $1)`,
        [hashPassword('SomePass#123')],
      );
    },
    (err: unknown) => {
      const code = extractPgErrorCode(err);
      return code === '23514' || code === '23505';
    },
  );

  // Attempt inserting leading/trailing whitespace duplicate
  await assert.rejects(
    async () => {
      await adminPool.query(
        `INSERT INTO public.users (id, institution_id, email, full_name, password_hash)
         VALUES ('usr-dup-space', 'inst-beta', '  alpha-admin@int-poc.test  ', 'مكرر 2', $1)`,
        [hashPassword('SomePass#123')],
      );
    },
    (err: unknown) => {
      const code = extractPgErrorCode(err);
      return code === '23514' || code === '23505';
    },
  );

  // Logging in with mixed-case and whitespace resolves canonically to inst-alpha admin
  const res = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: '  ALPHA-ADMIN@INT-POC.TEST  ', password: TEST_PASSWORDS.alphaAdmin },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.user.id, 'usr-alpha-admin');
  assert.equal(res.json.user.institutionId, 'inst-alpha');
  assert.equal(res.json.user.email, 'alpha-admin@int-poc.test');
});

test('4. Separated App Security Audit Log: logs unknown-email attempts without attributing to any school and blocks school runtime reads', async () => {
  const beforeSchoolLogs = await adminPool.query<{ cnt: number }>(
    'SELECT count(*)::int AS cnt FROM public.audit_logs',
  );

  const res = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'unknown.intruder@outside.test', password: 'GuessPassword#99' },
  });
  assert.equal(res.status, 401);

  // School audit_logs must remain untouched (0 attributed rows)
  const afterSchoolLogs = await adminPool.query<{ cnt: number }>(
    'SELECT count(*)::int AS cnt FROM public.audit_logs',
  );
  assert.equal(afterSchoolLogs.rows[0].cnt, beforeSchoolLogs.rows[0].cnt);

  // Separated app_security_audit_logs must record the unattributed event safely masked
  const secLogs = await adminPool.query<{
    event_type: string;
    attempted_email_masked: string;
    client_ip: string;
    outcome: string;
  }>(
    "SELECT event_type, attempted_email_masked, client_ip, outcome FROM public.app_security_audit_logs WHERE event_type = 'UNKNOWN_EMAIL_LOGIN_FAILED' ORDER BY created_at DESC LIMIT 1",
  );
  assert.equal(secLogs.rows.length, 1);
  assert.equal(secLogs.rows[0].attempted_email_masked, 'u***@outside.test');
  assert.equal(secLogs.rows[0].outcome, 'DENIED');

  // school_app_runtime CANNOT read, update, or delete app_security_audit_logs
  await assert.rejects(
    async () => {
      await runtimePool.query('SELECT * FROM public.app_security_audit_logs');
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );
  await assert.rejects(
    async () => {
      await runtimePool.query('DELETE FROM public.app_security_audit_logs');
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );
});

test('5. Login Protection: enforces rate limiting on repeated bad passwords and returns identical anti-enumeration responses', async () => {
  const existingEmail = 'alpha-teacher@int-poc.test';
  const missingEmail = 'never-registered@int-poc.test';

  // Compare single 401 failure response parity between existing and missing email
  const failExisting1 = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: existingEmail, password: 'WrongPassword1!' },
  });
  const failMissing1 = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: missingEmail, password: 'WrongPassword1!' },
  });

  assert.equal(failExisting1.status, 401);
  assert.equal(failMissing1.status, 401);
  assert.deepEqual(failExisting1.json, failMissing1.json);

  // Exhaust remaining 4 allowed failures (total 5) for BOTH existing and missing emails
  for (let i = 2; i <= 5; i++) {
    const rExist = await httpReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: existingEmail, password: `WrongPassword${i}!` },
    });
    const rMiss = await httpReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: missingEmail, password: `WrongPassword${i}!` },
    });
    assert.equal(rExist.status, 401);
    assert.equal(rMiss.status, 401);
    assert.deepEqual(rExist.json, rMiss.json);
  }

  // Attempt #6 MUST be rate-limited (429) for BOTH — even if existing account sends the RIGHT password!
  const lockedExistingRightPassword = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: existingEmail, password: TEST_PASSWORDS.alphaTeacher },
  });
  const lockedMissing = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: missingEmail, password: 'AnyPassword' },
  });

  assert.equal(lockedExistingRightPassword.status, 429);
  assert.equal(lockedMissing.status, 429);
  assert.deepEqual(lockedExistingRightPassword.json, lockedMissing.json);
  assert.ok(Number(lockedExistingRightPassword.headers.get('retry-after')) > 0);
  assert.ok(Number(lockedMissing.headers.get('retry-after')) > 0);

  // Confirm LOGIN_RATE_LIMITED recorded in app_security_audit_logs
  const rateEvents = await adminPool.query<{ cnt: number }>(
    "SELECT count(*)::int AS cnt FROM public.app_security_audit_logs WHERE event_type = 'LOGIN_RATE_LIMITED'",
  );
  assert.ok(rateEvents.rows[0].cnt >= 2);

  // Advance clock past lockout window -> valid login succeeds cleanly
  currentNow += RATE_LOCKOUT_MS + 5000;
  const unlockedLogin = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: existingEmail, password: TEST_PASSWORDS.alphaTeacher },
  });
  assert.equal(unlockedLogin.status, 200);

  // Also test per-IP rate limiting across distinct unknown/valid emails from same IP
  const ipApp = createHardenedApp({
    pool: runtimePool,
    nowFn: () => currentNow,
    rateLimit: {
      windowMs: RATE_WINDOW_MS,
      lockoutMs: RATE_LOCKOUT_MS,
      maxEmailFailures: 5,
      maxIpFailures: 3,
    },
  });
  let ipServer!: Server;
  let ipBaseUrl = '';
  await new Promise<void>((resolve) => {
    ipServer = ipApp.listen(0, '127.0.0.1', () => {
      const addr = ipServer.address() as AddressInfo;
      ipBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
  try {
    await adminPool.query("DELETE FROM public.app_login_rate_limits WHERE rate_key LIKE 'ip:%'");
    for (let k = 1; k <= 3; k++) {
      const res = await httpReq(ipBaseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: `spray-${k}@outside.test`, password: 'SprayPassword!' },
      });
      assert.equal(res.status, 401);
    }
    // Attempt #4 from the same IP with a brand new email MUST be blocked (429) by IP limit
    const ipBlocked = await httpReq(ipBaseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'alpha-admin@int-poc.test', password: TEST_PASSWORDS.alphaAdmin },
    });
    assert.equal(ipBlocked.status, 429);
    await adminPool.query("DELETE FROM public.app_login_rate_limits WHERE rate_key LIKE 'ip:%'");
  } finally {
    await new Promise<void>((resolve, reject) => {
      ipServer.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test('6. Core tenant isolation, RBAC, single-connection pool PID reuse, and transaction rollback remain intact', async () => {
  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin, singleConnBaseUrl);
  const betaToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin, singleConnBaseUrl);
  const teacherToken = await login('alpha-teacher@int-poc.test', TEST_PASSWORDS.alphaTeacher);

  // Cross-tenant block
  assert.equal(
    (await httpReq(baseUrl, '/api/institutions/inst-beta/students', { token: alphaToken })).status,
    403,
  );
  // Teacher RBAC block on mutation + school audit logs
  assert.equal(
    (
      await httpReq(baseUrl, '/api/students', {
        method: 'POST',
        token: teacherToken,
        body: { studentNumber: 'T-01', fullName: 'مرفوض', grade: 'الأول', section: 'أ' },
      })
    ).status,
    403,
  );
  assert.equal((await httpReq(baseUrl, '/api/audit-logs', { token: teacherToken })).status, 403);

  // Single-connection pool reuse (max: 1) check
  const reqAlpha = await httpReq(singleConnBaseUrl, '/api/students', { token: alphaToken });
  assert.equal(reqAlpha.status, 200);
  const pid1 = reqAlpha.json.backendPid;

  const client = await singleConnPool.connect();
  try {
    const probe = await client.query<{ pid: number; guc: string | null }>(
      "SELECT pg_backend_pid() AS pid, NULLIF(current_setting('app.current_institution_id', true), '') AS guc",
    );
    assert.equal(probe.rows[0].pid, pid1);
    assert.equal(probe.rows[0].guc, null);
  } finally {
    client.release();
  }

  const reqBeta = await httpReq(singleConnBaseUrl, '/api/students', { token: betaToken });
  assert.equal(reqBeta.status, 200);
  assert.equal(reqBeta.json.backendPid, pid1);
  assert.ok(reqBeta.json.students.every((s: any) => s.institutionId === 'inst-beta'));

  // Mid-transaction batch rollback
  const batchFail = await httpReq(baseUrl, '/api/students/batch', {
    method: 'POST',
    token: alphaToken,
    body: {
      students: [
        {
          studentNumber: 'HARD-RB-1',
          fullName: 'طالب تراجع محصن',
          grade: 'الأول الابتدائي',
          section: 'أ',
        },
        {
          studentNumber: '1001',
          fullName: 'طالب مكرر',
          grade: 'الأول الابتدائي',
          section: 'ب',
        },
      ],
    },
  });
  assert.equal(batchFail.status, 409);

  const checkRollback = await withTenantContext(runtimePool, 'inst-alpha', async (tx) =>
    tx.select().from(schema.students).where(eq(schema.students.studentNumber, 'HARD-RB-1')),
  );
  assert.equal(checkRollback.length, 0);
});
