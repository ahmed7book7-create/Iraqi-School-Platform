import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import type { Server } from 'node:http';
import { createBackendApp } from '../src/app.ts';
import { hashPassword, verifyPassword } from '../src/security/password.ts';
import { InMemoryRepository } from '../src/store/inMemoryRepository.ts';

const TEST_PASSWORDS = {
  alphaAdminPassword: 'AlphaAdmin#TestPass1',
  alphaTeacherPassword: 'AlphaTeacher#TestPass2',
  betaAdminPassword: 'BetaAdmin#TestPass3',
  betaTeacherPassword: 'BetaTeacher#TestPass4',
};

let currentNow = Date.UTC(2026, 8, 15, 10, 0, 0);
const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour

const repo = new InMemoryRepository(TEST_PASSWORDS);
const app = createBackendApp({
  repo,
  sessionTtlMs: SESSION_TTL_MS,
  nowFn: () => currentNow,
});

let server: Server;
let baseUrl = '';

async function apiRequest(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<{ status: number; json: Record<string, any> }> {
  const headers: Record<string, string> = {
    ...(options.headers ?? {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const json = (await response.json()) as Record<string, any>;
  return { status: response.status, json };
}

async function loginAs(email: string, password: string): Promise<string> {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200, `Login should succeed for ${email}`);
  assert.ok(typeof res.json.token === 'string' && res.json.token.length >= 32);
  return res.json.token as string;
}

before(async () => {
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
});

test('1. scrypt hashes passwords with unique per-user salts and verifies securely', () => {
  const h1 = hashPassword('SamplePass!123');
  const h2 = hashPassword('SamplePass!123');
  assert.notEqual(h1, h2, 'Identical passwords must produce different salted hashes');
  assert.ok(h1.startsWith('scrypt$'));
  assert.equal(verifyPassword('SamplePass!123', h1), true);
  assert.equal(verifyPassword('WrongPass!123', h1), false);
});

test('2. Health check and unauthenticated requests rejection (401)', async () => {
  const health = await apiRequest('/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');

  for (const route of ['/api/auth/me', '/api/schools/current', '/api/students', '/api/audit-logs']) {
    const res = await apiRequest(route);
    assert.equal(res.status, 401, `Expected 401 on unauthenticated ${route}`);
  }

  const badTokenRes = await apiRequest('/api/students', { token: 'forged-invalid-token' });
  assert.equal(badTokenRes.status, 401);
});

test('3. Valid and invalid login enforcement', async () => {
  const missingFields = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'alpha-admin@school-poc.test' },
  });
  assert.equal(missingFields.status, 400);

  const wrongPassword = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'alpha-admin@school-poc.test', password: 'WrongPassword!' },
  });
  assert.equal(wrongPassword.status, 401);

  const unknownUser = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'nobody@school-poc.test', password: TEST_PASSWORDS.alphaAdminPassword },
  });
  assert.equal(unknownUser.status, 401);

  const token = await loginAs('alpha-admin@school-poc.test', TEST_PASSWORDS.alphaAdminPassword);
  const me = await apiRequest('/api/auth/me', { token });
  assert.equal(me.status, 200);
  assert.equal(me.json.user.schoolId, 'school-alpha');
  assert.equal(me.json.user.role, 'school_admin');
  assert.equal(me.json.user.passwordHash, undefined, 'passwordHash must never be exposed');
});

test('4. School Alpha admin and School Beta admin access only their own institution data (zero leakage)', async () => {
  const alphaToken = await loginAs('alpha-admin@school-poc.test', TEST_PASSWORDS.alphaAdminPassword);
  const betaToken = await loginAs('beta-admin@school-poc.test', TEST_PASSWORDS.betaAdminPassword);

  const alphaSchool = await apiRequest('/api/schools/current', { token: alphaToken });
  assert.equal(alphaSchool.status, 200);
  assert.equal(alphaSchool.json.school.id, 'school-alpha');

  const betaSchool = await apiRequest('/api/schools/current', { token: betaToken });
  assert.equal(betaSchool.status, 200);
  assert.equal(betaSchool.json.school.id, 'school-beta');

  const alphaStudents = await apiRequest('/api/students', { token: alphaToken });
  assert.equal(alphaStudents.status, 200);
  assert.equal(alphaStudents.json.schoolId, 'school-alpha');
  assert.equal(alphaStudents.json.students.length, 2);
  assert.ok(alphaStudents.json.students.every((s: any) => s.schoolId === 'school-alpha'));

  const betaStudents = await apiRequest('/api/students', { token: betaToken });
  assert.equal(betaStudents.status, 200);
  assert.equal(betaStudents.json.schoolId, 'school-beta');
  assert.equal(betaStudents.json.students.length, 2);
  assert.ok(betaStudents.json.students.every((s: any) => s.schoolId === 'school-beta'));
});

test('5. Cross-tenant isolation blocks URL, query, header, body, and record-ID tampering (403)', async () => {
  const alphaToken = await loginAs('alpha-admin@school-poc.test', TEST_PASSWORDS.alphaAdminPassword);

  // URL param tampering
  const urlSchoolRes = await apiRequest('/api/schools/school-beta', { token: alphaToken });
  assert.equal(urlSchoolRes.status, 403);

  const urlStudentsRes = await apiRequest('/api/schools/school-beta/students', {
    token: alphaToken,
  });
  assert.equal(urlStudentsRes.status, 403);

  // Query param tampering
  const queryTamperRes = await apiRequest('/api/students?schoolId=school-beta', {
    token: alphaToken,
  });
  assert.equal(queryTamperRes.status, 403);

  // Header tampering
  const headerTamperRes = await apiRequest('/api/students', {
    token: alphaToken,
    headers: { 'x-school-id': 'school-beta' },
  });
  assert.equal(headerTamperRes.status, 403);

  // Body schoolId spoofing on POST
  const bodySpoofRes = await apiRequest('/api/students', {
    method: 'POST',
    token: alphaToken,
    body: {
      schoolId: 'school-beta',
      studentNumber: 'HACK-999',
      fullName: 'محاولة حقن مؤسسة',
      grade: 'الأول الابتدائي',
      section: 'أ',
    },
  });
  assert.equal(bodySpoofRes.status, 403);

  // Direct record-ID mutation on School Beta's student
  const crossUpdateRes = await apiRequest('/api/students/stu-beta-1', {
    method: 'PATCH',
    token: alphaToken,
    body: { fullName: 'تعديل غير مصرح' },
  });
  assert.equal(crossUpdateRes.status, 403);

  const crossDeleteRes = await apiRequest('/api/students/stu-beta-1', {
    method: 'DELETE',
    token: alphaToken,
  });
  assert.equal(crossDeleteRes.status, 403);

  // Verify School Beta data stayed completely intact
  const betaToken = await loginAs('beta-admin@school-poc.test', TEST_PASSWORDS.betaAdminPassword);
  const betaStudentsAfter = await apiRequest('/api/students', { token: betaToken });
  assert.equal(betaStudentsAfter.json.students.length, 2);
  assert.equal(betaStudentsAfter.json.students[0].fullName, 'يوسف طارق (طالب الأفق)');
});

test('6. RBAC prevents teachers from executing school_admin operations (403) while allowing read', async () => {
  const alphaTeacherToken = await loginAs(
    'alpha-teacher@school-poc.test',
    TEST_PASSWORDS.alphaTeacherPassword,
  );
  const betaTeacherToken = await loginAs(
    'beta-teacher@school-poc.test',
    TEST_PASSWORDS.betaTeacherPassword,
  );

  // Teacher can read own school students
  const teacherRead = await apiRequest('/api/students', { token: alphaTeacherToken });
  assert.equal(teacherRead.status, 200);
  assert.equal(teacherRead.json.students.length, 2);

  // Teacher from Beta cannot read Alpha
  const betaTeacherCrossRead = await apiRequest('/api/schools/school-alpha/students', {
    token: betaTeacherToken,
  });
  assert.equal(betaTeacherCrossRead.status, 403);

  // Teacher cannot create, update, delete students, or view audit logs
  const teacherCreate = await apiRequest('/api/students', {
    method: 'POST',
    token: alphaTeacherToken,
    body: {
      studentNumber: 'A-1999',
      fullName: 'طالب بواسطة معلم',
      grade: 'الأول الابتدائي',
      section: 'أ',
    },
  });
  assert.equal(teacherCreate.status, 403);

  const teacherUpdate = await apiRequest('/api/students/stu-alpha-1', {
    method: 'PATCH',
    token: alphaTeacherToken,
    body: { fullName: 'تعديل معلم' },
  });
  assert.equal(teacherUpdate.status, 403);

  const teacherDelete = await apiRequest('/api/students/stu-alpha-1', {
    method: 'DELETE',
    token: alphaTeacherToken,
  });
  assert.equal(teacherDelete.status, 403);

  const teacherAudit = await apiRequest('/api/audit-logs', { token: alphaTeacherToken });
  assert.equal(teacherAudit.status, 403);
});

test('7. School Admin full CRUD lifecycle inside own school + validation', async () => {
  const alphaToken = await loginAs('alpha-admin@school-poc.test', TEST_PASSWORDS.alphaAdminPassword);

  const invalidCreate = await apiRequest('/api/students', {
    method: 'POST',
    token: alphaToken,
    body: { fullName: 'ا', studentNumber: '1', grade: '', section: '' },
  });
  assert.equal(invalidCreate.status, 400);

  const createRes = await apiRequest('/api/students', {
    method: 'POST',
    token: alphaToken,
    body: {
      studentNumber: 'A-1003',
      fullName: 'زياد ماجد (طالب جديد)',
      grade: 'الخامس الابتدائي',
      section: 'أ',
    },
  });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.json.student.schoolId, 'school-alpha');
  const createdId = createRes.json.student.id as string;

  const updateRes = await apiRequest(`/api/students/${createdId}`, {
    method: 'PATCH',
    token: alphaToken,
    body: { fullName: 'زياد ماجد (محدّث)', grade: 'السادس الابتدائي' },
  });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.json.student.fullName, 'زياد ماجد (محدّث)');

  const deleteRes = await apiRequest(`/api/students/${createdId}`, {
    method: 'DELETE',
    token: alphaToken,
  });
  assert.equal(deleteRes.status, 200);
  assert.equal(deleteRes.json.deleted, true);

  const deleteMissing = await apiRequest(`/api/students/${createdId}`, {
    method: 'DELETE',
    token: alphaToken,
  });
  assert.equal(deleteMissing.status, 404);
});

test('8. Session revocation (logout) and session expiration enforcement', async () => {
  // Revocation via logout
  const tokenToRevoke = await loginAs('alpha-admin@school-poc.test', TEST_PASSWORDS.alphaAdminPassword);
  const beforeLogout = await apiRequest('/api/students', { token: tokenToRevoke });
  assert.equal(beforeLogout.status, 200);

  const logoutRes = await apiRequest('/api/auth/logout', {
    method: 'POST',
    token: tokenToRevoke,
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutRes.json.loggedOut, true);

  const afterLogout = await apiRequest('/api/students', { token: tokenToRevoke });
  assert.equal(afterLogout.status, 401);

  // Expiration via clock advancement past TTL
  const tokenToExpire = await loginAs('beta-admin@school-poc.test', TEST_PASSWORDS.betaAdminPassword);
  const beforeExpiry = await apiRequest('/api/students', { token: tokenToExpire });
  assert.equal(beforeExpiry.status, 200);

  currentNow += SESSION_TTL_MS + 1000;
  const afterExpiry = await apiRequest('/api/students', { token: tokenToExpire });
  assert.equal(afterExpiry.status, 401);
});

test('9. Audit logs record sensitive operations & blocked attempts isolated per school', async () => {
  const alphaToken = await loginAs('alpha-admin@school-poc.test', TEST_PASSWORDS.alphaAdminPassword);
  const betaToken = await loginAs('beta-admin@school-poc.test', TEST_PASSWORDS.betaAdminPassword);

  const alphaLogsRes = await apiRequest('/api/audit-logs', { token: alphaToken });
  assert.equal(alphaLogsRes.status, 200);
  const alphaActions = new Set(alphaLogsRes.json.logs.map((entry: any) => entry.action));

  assert.ok(alphaActions.has('LOGIN_SUCCESS'));
  assert.ok(alphaActions.has('LOGIN_FAILED'));
  assert.ok(alphaActions.has('STUDENT_CREATED'));
  assert.ok(alphaActions.has('STUDENT_UPDATED'));
  assert.ok(alphaActions.has('STUDENT_DELETED'));
  assert.ok(alphaActions.has('RBAC_DENIED'));
  assert.ok(alphaActions.has('TENANT_ACCESS_DENIED'));
  assert.ok(alphaActions.has('LOGOUT'));

  // Beta admin audit log must NOT contain Alpha-only actions like Alpha's STUDENT_CREATED
  const betaLogsRes = await apiRequest('/api/audit-logs', { token: betaToken });
  assert.equal(betaLogsRes.status, 200);
  const betaHasAlphaStudentCreate = betaLogsRes.json.logs.some(
    (entry: any) =>
      entry.action === 'STUDENT_CREATED' && entry.actorSchoolId === 'school-alpha',
  );
  assert.equal(betaHasAlphaStudentCreate, false);
});
