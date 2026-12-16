import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../../postgres-poc/src/db/schema.ts';
import { createIntegrationApp } from '../src/app.ts';
import {
  createRuntimePool,
  extractPgErrorCode,
  withTenantContext,
} from '../src/db/postgres.ts';
import { hashPassword } from '../src/security/password.ts';

const TEST_PASSWORDS = {
  alphaAdmin: 'AlphaAdmin#Int1',
  alphaTeacher: 'AlphaTeacher#Int2',
  betaAdmin: 'BetaAdmin#Int3',
  betaTeacher: 'BetaTeacher#Int4',
};

let currentNow = Date.UTC(2026, 9, 1, 9, 0, 0);
const SESSION_TTL_MS = 60 * 60 * 1000;

let adminSetupPool: Pool;
let runtimePool: Pool;
let singleConnPool: Pool;
let server: Server;
let singleConnServer: Server;
let baseUrl = '';
let singleConnBaseUrl = '';

async function httpReq(
  targetBaseUrl: string,
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; json: Record<string, any> }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${targetBaseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, json };
}

async function login(email: string, password: string, url = baseUrl): Promise<string> {
  const res = await httpReq(url, '/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login failed for ${email}: ${JSON.stringify(res.json)}`);
  return res.json.token as string;
}

before(async () => {
  // Only test harness uses pgadmin strictly for deterministic seeding before HTTP tests begin.
  adminSetupPool = new Pool({
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'pgadmin',
    password: process.env.PGPASSWORD ?? 'pgadmin',
    database: process.env.PGDATABASE ?? 'school_platform_test',
    max: 3,
    ssl: false,
  });

  const adminDb = drizzle(adminSetupPool, { schema });
  await adminDb.delete(schema.auditLogs);
  await adminDb.delete(schema.sessions);
  await adminDb.delete(schema.students);
  await adminDb.delete(schema.memberships);
  await adminDb.delete(schema.users);
  await adminDb.delete(schema.institutions);

  await adminDb.insert(schema.institutions).values([
    { id: 'inst-alpha', code: 'ALPHA', name: 'مدرسة النور الابتدائية', sector: 'school' },
    { id: 'inst-beta', code: 'BETA', name: 'مدرسة الأفق النموذجية', sector: 'school' },
  ]);

  await adminDb.insert(schema.users).values([
    {
      id: 'usr-alpha-admin',
      institutionId: 'inst-alpha',
      email: 'alpha-admin@int-poc.test',
      fullName: 'مدير مدرسة النور',
      passwordHash: hashPassword(TEST_PASSWORDS.alphaAdmin),
    },
    {
      id: 'usr-alpha-teacher',
      institutionId: 'inst-alpha',
      email: 'alpha-teacher@int-poc.test',
      fullName: 'معلم مدرسة النور',
      passwordHash: hashPassword(TEST_PASSWORDS.alphaTeacher),
    },
    {
      id: 'usr-beta-admin',
      institutionId: 'inst-beta',
      email: 'beta-admin@int-poc.test',
      fullName: 'مدير مدرسة الأفق',
      passwordHash: hashPassword(TEST_PASSWORDS.betaAdmin),
    },
    {
      id: 'usr-beta-teacher',
      institutionId: 'inst-beta',
      email: 'beta-teacher@int-poc.test',
      fullName: 'معلم مدرسة الأفق',
      passwordHash: hashPassword(TEST_PASSWORDS.betaTeacher),
    },
  ]);

  await adminDb.insert(schema.memberships).values([
    { id: 'mem-1', institutionId: 'inst-alpha', userId: 'usr-alpha-admin', role: 'school_admin' },
    { id: 'mem-2', institutionId: 'inst-alpha', userId: 'usr-alpha-teacher', role: 'teacher' },
    { id: 'mem-3', institutionId: 'inst-beta', userId: 'usr-beta-admin', role: 'school_admin' },
    { id: 'mem-4', institutionId: 'inst-beta', userId: 'usr-beta-teacher', role: 'teacher' },
  ]);

  await adminDb.insert(schema.students).values([
    {
      id: 'stu-alpha-1',
      institutionId: 'inst-alpha',
      studentNumber: '1001',
      fullName: 'أحمد سامي (النور)',
      grade: 'الأول الابتدائي',
      section: 'أ',
      createdByUserId: 'usr-alpha-admin',
    },
    {
      id: 'stu-alpha-2',
      institutionId: 'inst-alpha',
      studentNumber: '1002',
      fullName: 'سارة عادل (النور)',
      grade: 'الثاني الابتدائي',
      section: 'ب',
      createdByUserId: 'usr-alpha-admin',
    },
    {
      id: 'stu-beta-1',
      institutionId: 'inst-beta',
      studentNumber: '2001',
      fullName: 'يوسف طارق (الأفق)',
      grade: 'الثالث الابتدائي',
      section: 'أ',
      createdByUserId: 'usr-beta-admin',
    },
    {
      id: 'stu-beta-2',
      institutionId: 'inst-beta',
      studentNumber: '2002',
      fullName: 'مريم ناصر (الأفق)',
      grade: 'الرابع الابتدائي',
      section: 'ج',
      createdByUserId: 'usr-beta-admin',
    },
  ]);

  // Express servers strictly use app_runtime pools!
  runtimePool = createRuntimePool({ max: 16 });
  singleConnPool = createRuntimePool({ max: 1 });

  const app = createIntegrationApp({
    pool: runtimePool,
    sessionTtlMs: SESSION_TTL_MS,
    nowFn: () => currentNow,
  });

  const singleConnApp = createIntegrationApp({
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
    singleConnServer = singleConnApp.listen(0, '127.0.0.1', () => {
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
  await adminSetupPool.end();
});

test('1 & 2. Both school principals log in and read strictly their own PostgreSQL institution data', async () => {
  const health = await httpReq(baseUrl, '/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.database, 'postgresql-connected');

  const wrongPass = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: 'alpha-admin@int-poc.test', password: 'WrongPassword!' },
  });
  assert.equal(wrongPass.status, 401);

  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
  const betaToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin);

  const alphaInst = await httpReq(baseUrl, '/api/institutions/current', { token: alphaToken });
  assert.equal(alphaInst.status, 200);
  assert.equal(alphaInst.json.institution.id, 'inst-alpha');

  const betaInst = await httpReq(baseUrl, '/api/institutions/current', { token: betaToken });
  assert.equal(betaInst.status, 200);
  assert.equal(betaInst.json.institution.id, 'inst-beta');

  const alphaStudents = await httpReq(baseUrl, '/api/students', { token: alphaToken });
  assert.equal(alphaStudents.status, 200);
  assert.equal(alphaStudents.json.students.length, 2);
  assert.ok(alphaStudents.json.students.every((s: any) => s.institutionId === 'inst-alpha'));

  const betaStudents = await httpReq(baseUrl, '/api/students', { token: betaToken });
  assert.equal(betaStudents.status, 200);
  assert.equal(betaStudents.json.students.length, 2);
  assert.ok(betaStudents.json.students.every((s: any) => s.institutionId === 'inst-beta'));
});

test('3. Cross-tenant access tampering (URL, query, header, body, record ID) is blocked (403/404)', async () => {
  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);

  // URL params
  assert.equal(
    (await httpReq(baseUrl, '/api/institutions/inst-beta', { token: alphaToken })).status,
    403,
  );
  assert.equal(
    (await httpReq(baseUrl, '/api/institutions/inst-beta/students', { token: alphaToken })).status,
    403,
  );

  // Query params
  assert.equal(
    (await httpReq(baseUrl, '/api/students?institutionId=inst-beta', { token: alphaToken })).status,
    403,
  );
  assert.equal(
    (await httpReq(baseUrl, '/api/students?schoolId=inst-beta', { token: alphaToken })).status,
    403,
  );

  // Headers
  assert.equal(
    (
      await httpReq(baseUrl, '/api/students', {
        token: alphaToken,
        headers: { 'x-institution-id': 'inst-beta' },
      })
    ).status,
    403,
  );

  // Request body spoofing
  assert.equal(
    (
      await httpReq(baseUrl, '/api/students', {
        method: 'POST',
        token: alphaToken,
        body: {
          institutionId: 'inst-beta',
          studentNumber: 'SPOOF-1',
          fullName: 'طالب مخترق',
          grade: 'الأول الابتدائي',
          section: 'أ',
        },
      })
    ).status,
    403,
  );

  // Cross-tenant record ID hidden by PostgreSQL RLS -> 404 & 0 rows touched
  assert.equal(
    (
      await httpReq(baseUrl, '/api/students/stu-beta-1', {
        method: 'PATCH',
        token: alphaToken,
        body: { fullName: 'محاولة تعديل مدرسة أخرى' },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await httpReq(baseUrl, '/api/students/stu-beta-1', {
        method: 'DELETE',
        token: alphaToken,
      })
    ).status,
    404,
  );

  // Confirm School Beta student remains unchanged directly in PostgreSQL
  const betaRows = await withTenantContext(runtimePool, 'inst-beta', async (tx) =>
    tx.select().from(schema.students).where(eq(schema.students.id, 'stu-beta-1')),
  );
  assert.equal(betaRows.length, 1);
  assert.equal(betaRows[0].fullName, 'يوسف طارق (الأفق)');
});

test('4. RBAC blocks teacher from principal mutations & audit logs (403) while permitting own-school read', async () => {
  const teacherToken = await login('alpha-teacher@int-poc.test', TEST_PASSWORDS.alphaTeacher);

  const readRes = await httpReq(baseUrl, '/api/students', { token: teacherToken });
  assert.equal(readRes.status, 200);
  assert.equal(readRes.json.students.length, 2);

  assert.equal(
    (
      await httpReq(baseUrl, '/api/students', {
        method: 'POST',
        token: teacherToken,
        body: {
          studentNumber: 'T-999',
          fullName: 'محاولة معلم',
          grade: 'الأول الابتدائي',
          section: 'أ',
        },
      })
    ).status,
    403,
  );

  assert.equal(
    (
      await httpReq(baseUrl, '/api/students/stu-alpha-1', {
        method: 'PATCH',
        token: teacherToken,
        body: { fullName: 'تعديل معلم' },
      })
    ).status,
    403,
  );

  assert.equal(
    (
      await httpReq(baseUrl, '/api/students/stu-alpha-1', {
        method: 'DELETE',
        token: teacherToken,
      })
    ).status,
    403,
  );

  assert.equal(
    (await httpReq(baseUrl, '/api/audit-logs', { token: teacherToken })).status,
    403,
  );
});

test('5. Express CRUD persists, updates, and deletes directly inside PostgreSQL', async () => {
  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);

  const createRes = await httpReq(baseUrl, '/api/students', {
    method: 'POST',
    token: alphaToken,
    body: {
      studentNumber: 'INT-1050',
      fullName: 'زياد فهد التكاملي',
      grade: 'الخامس الابتدائي',
      section: 'ب',
    },
  });
  assert.equal(createRes.status, 201);
  const createdId = createRes.json.student.id as string;

  // Verify directly inside PostgreSQL
  const pgAfterCreate = await withTenantContext(runtimePool, 'inst-alpha', async (tx) =>
    tx.select().from(schema.students).where(eq(schema.students.id, createdId)),
  );
  assert.equal(pgAfterCreate.length, 1);
  assert.equal(pgAfterCreate[0].fullName, 'زياد فهد التكاملي');

  const updateRes = await httpReq(baseUrl, `/api/students/${createdId}`, {
    method: 'PATCH',
    token: alphaToken,
    body: { fullName: 'زياد فهد المحدّث', section: 'ج' },
  });
  assert.equal(updateRes.status, 200);

  const pgAfterUpdate = await withTenantContext(runtimePool, 'inst-alpha', async (tx) =>
    tx.select().from(schema.students).where(eq(schema.students.id, createdId)),
  );
  assert.equal(pgAfterUpdate[0].fullName, 'زياد فهد المحدّث');
  assert.equal(pgAfterUpdate[0].section, 'ج');

  const deleteRes = await httpReq(baseUrl, `/api/students/${createdId}`, {
    method: 'DELETE',
    token: alphaToken,
  });
  assert.equal(deleteRes.status, 200);

  const pgAfterDelete = await withTenantContext(runtimePool, 'inst-alpha', async (tx) =>
    tx.select().from(schema.students).where(eq(schema.students.id, createdId)),
  );
  assert.equal(pgAfterDelete.length, 0);
});

test('6 & 7. Unauthenticated requests rejected (401), plus session revocation and expiration', async () => {
  for (const path of ['/api/auth/me', '/api/institutions/current', '/api/students', '/api/audit-logs']) {
    const res = await httpReq(baseUrl, path);
    assert.equal(res.status, 401);
  }
  assert.equal(
    (await httpReq(baseUrl, '/api/students', { token: 'invalid-token-xyz' })).status,
    401,
  );

  // Logout revocation
  const revocableToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
  assert.equal((await httpReq(baseUrl, '/api/students', { token: revocableToken })).status, 200);
  assert.equal(
    (await httpReq(baseUrl, '/api/auth/logout', { method: 'POST', token: revocableToken })).status,
    200,
  );
  assert.equal((await httpReq(baseUrl, '/api/students', { token: revocableToken })).status, 401);

  // Expiration via clock advance
  const expiringToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin);
  assert.equal((await httpReq(baseUrl, '/api/students', { token: expiringToken })).status, 200);
  currentNow += SESSION_TTL_MS + 1000;
  assert.equal((await httpReq(baseUrl, '/api/students', { token: expiringToken })).status, 401);
});

test('8. 24 concurrent HTTP requests across both schools complete safely with zero cross-tenant bleed', async () => {
  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
  const betaToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin);

  const alphaWrites = Array.from({ length: 6 }, (_, i) =>
    httpReq(baseUrl, '/api/students', {
      method: 'POST',
      token: alphaToken,
      body: {
        studentNumber: `CONC-A-${i}`,
        fullName: `طالب متزامن أ-${i}`,
        grade: 'الرابع الابتدائي',
        section: 'أ',
      },
    }),
  );

  const betaWrites = Array.from({ length: 6 }, (_, i) =>
    httpReq(baseUrl, '/api/students', {
      method: 'POST',
      token: betaToken,
      body: {
        studentNumber: `CONC-B-${i}`,
        fullName: `طالب متزامن ب-${i}`,
        grade: 'الخامس الابتدائي',
        section: 'ب',
      },
    }),
  );

  const alphaReads = Array.from({ length: 6 }, () =>
    httpReq(baseUrl, '/api/students', { token: alphaToken }),
  );
  const betaReads = Array.from({ length: 6 }, () =>
    httpReq(baseUrl, '/api/students', { token: betaToken }),
  );

  const [alphaWriteResults, betaWriteResults, alphaReadResults, betaReadResults] =
    await Promise.all([
      Promise.all(alphaWrites),
      Promise.all(betaWrites),
      Promise.all(alphaReads),
      Promise.all(betaReads),
    ]);
  const allResponses = [
    ...alphaWriteResults,
    ...betaWriteResults,
    ...alphaReadResults,
    ...betaReadResults,
  ];
  assert.equal(allResponses.length, 24);
  for (const r of allResponses) {
    assert.ok(r.status === 200 || r.status === 201, `Unexpected concurrent status ${r.status}`);
  }

  for (const r of alphaReadResults) {
    assert.equal(r.json.institutionId, 'inst-alpha');
    assert.ok(r.json.students.every((s: any) => s.institutionId === 'inst-alpha'));
  }
  for (const r of betaReadResults) {
    assert.equal(r.json.institutionId, 'inst-beta');
    assert.ok(r.json.students.every((s: any) => s.institutionId === 'inst-beta'));
  }

  const alphaFinal = await httpReq(baseUrl, '/api/students', { token: alphaToken });
  const betaFinal = await httpReq(baseUrl, '/api/students', { token: betaToken });
  assert.equal(alphaFinal.json.students.length, 8); // 2 seeded + 6 concurrent
  assert.equal(betaFinal.json.students.length, 8); // 2 seeded + 6 concurrent
});

test('9. pg.Pool connection reuse (max: 1) guarantees zero tenant context leakage across sequential requests', async () => {
  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin, singleConnBaseUrl);
  const betaToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin, singleConnBaseUrl);

  const req1 = await httpReq(singleConnBaseUrl, '/api/students', { token: alphaToken });
  assert.equal(req1.status, 200);
  const pid1 = req1.json.backendPid;
  assert.ok(req1.json.students.every((s: any) => s.institutionId === 'inst-alpha'));

  // Probe the exact reused physical connection WITHOUT setting app.current_institution_id
  const client = await singleConnPool.connect();
  try {
    const pidProbe = await client.query<{ pid: number; current_setting: string | null }>(
      "SELECT pg_backend_pid() AS pid, NULLIF(current_setting('app.current_institution_id', true), '') AS current_setting",
    );
    assert.equal(pidProbe.rows[0].pid, pid1, 'Single-connection pool must reuse same PostgreSQL backend PID');
    assert.equal(
      pidProbe.rows[0].current_setting,
      null,
      'Tenant GUC must be cleared/reset after transaction release',
    );
    const rawStudentsProbe = await client.query('SELECT count(*)::int AS cnt FROM students');
    assert.equal(rawStudentsProbe.rows[0].cnt, 0, 'Unscoped query on reused connection must see 0 rows');
  } finally {
    client.release();
  }

  // Now run School Beta request on the exact same reused PID
  const req2 = await httpReq(singleConnBaseUrl, '/api/students', { token: betaToken });
  assert.equal(req2.status, 200);
  assert.equal(req2.json.backendPid, pid1, 'School Beta request reused the exact same PostgreSQL PID');
  assert.equal(req2.json.institutionId, 'inst-beta');
  assert.ok(req2.json.students.every((s: any) => s.institutionId === 'inst-beta'));
});

test('10. Mid-transaction batch failure rolls back completely with zero partial records', async () => {
  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);

  const batchFail = await httpReq(baseUrl, '/api/students/batch', {
    method: 'POST',
    token: alphaToken,
    body: {
      students: [
        {
          studentNumber: 'BATCH-ROLLBACK-1',
          fullName: 'طالب أول قبل الفشل',
          grade: 'الأول الابتدائي',
          section: 'أ',
        },
        {
          studentNumber: '1001', // duplicate inside inst-alpha -> triggers 23505
          fullName: 'طالب مكرر يسبب التراجع',
          grade: 'الأول الابتدائي',
          section: 'ب',
        },
      ],
    },
  });
  assert.equal(batchFail.status, 409);

  // Verify BATCH-ROLLBACK-1 was NOT persisted in PostgreSQL
  const rows = await withTenantContext(runtimePool, 'inst-alpha', async (tx) =>
    tx
      .select()
      .from(schema.students)
      .where(eq(schema.students.studentNumber, 'BATCH-ROLLBACK-1')),
  );
  assert.equal(rows.length, 0, 'Rolled-back transaction must leave zero partial rows');
});

test('11. Audit logs capture sensitive operations & denied attempts isolated per school', async () => {
  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
  const betaToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin);

  const alphaLogs = await httpReq(baseUrl, '/api/audit-logs', { token: alphaToken });
  assert.equal(alphaLogs.status, 200);
  const alphaActions = new Set(alphaLogs.json.logs.map((l: any) => l.action));

  for (const expectedAction of [
    'LOGIN_SUCCESS',
    'LOGIN_FAILED',
    'LOGOUT',
    'STUDENT_CREATED',
    'STUDENT_UPDATED',
    'STUDENT_DELETED',
    'RBAC_DENIED',
    'TENANT_ACCESS_DENIED',
  ]) {
    assert.ok(alphaActions.has(expectedAction), `Missing audit action ${expectedAction}`);
  }

  const betaLogs = await httpReq(baseUrl, '/api/audit-logs', { token: betaToken });
  assert.equal(betaLogs.status, 200);
  assert.ok(betaLogs.json.logs.every((l: any) => l.institutionId === 'inst-beta'));
});

test('12. Missing membership rejection, SQL injection resistance, and honest app_runtime threat-model verification', async () => {
  // 12a. Membership revoked in DB -> existing token immediately rejected (401)
  const betaTeacherToken = await login('beta-teacher@int-poc.test', TEST_PASSWORDS.betaTeacher);
  assert.equal((await httpReq(baseUrl, '/api/students', { token: betaTeacherToken })).status, 200);

  const adminDb = drizzle(adminSetupPool, { schema });
  await adminDb.delete(schema.memberships).where(eq(schema.memberships.id, 'mem-4'));

  const afterMembershipRemoved = await httpReq(baseUrl, '/api/students', {
    token: betaTeacherToken,
  });
  assert.equal(afterMembershipRemoved.status, 401);

  // Restore membership
  await adminDb.insert(schema.memberships).values({
    id: 'mem-4',
    institutionId: 'inst-beta',
    userId: 'usr-beta-teacher',
    role: 'teacher',
  });

  // 12b. SQL Injection payloads in login & student creation are treated strictly as literal data
  const sqliLogin = await httpReq(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: {
      email: "' OR '1'='1'; --",
      password: "' OR '1'='1",
    },
  });
  assert.equal(sqliLogin.status, 401);

  const alphaToken = await login('alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
  const sqliStudent = await httpReq(baseUrl, '/api/students', {
    method: 'POST',
    token: alphaToken,
    body: {
      studentNumber: 'SQLI-01',
      fullName: "'; SELECT set_config('app.current_institution_id','inst-beta',true); --",
      grade: 'الأول الابتدائي',
      section: 'أ',
    },
  });
  assert.equal(sqliStudent.status, 201);
  assert.equal(sqliStudent.json.student.institutionId, 'inst-alpha');

  // School Beta remains unaffected
  const betaToken = await login('beta-admin@int-poc.test', TEST_PASSWORDS.betaAdmin);
  const betaList = await httpReq(baseUrl, '/api/students', { token: betaToken });
  assert.equal(
    betaList.json.students.some((s: any) => s.studentNumber === 'SQLI-01'),
    false,
  );

  // 12c. Honest Threat Model check on app_runtime:
  // What app_runtime CANNOT do: read drizzle schema migrations or disable RLS
  await assert.rejects(
    async () => {
      await runtimePool.query('SELECT * FROM drizzle.__drizzle_migrations');
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );
  await assert.rejects(
    async () => {
      await runtimePool.query('ALTER TABLE students DISABLE ROW LEVEL SECURITY');
    },
    (err: unknown) => extractPgErrorCode(err) === '42501',
  );

  // What app_runtime CAN do if an attacker gained arbitrary SQL execution as app_runtime:
  // app_runtime itself calls set_config, so arbitrary SQL execution could switch tenant context.
  const directSetConfig = await withTenantContext(runtimePool, 'inst-beta', async (tx) =>
    tx.select().from(schema.students),
  );
  assert.ok(directSetConfig.length > 0 && directSetConfig.every((s) => s.institutionId === 'inst-beta'));
});
