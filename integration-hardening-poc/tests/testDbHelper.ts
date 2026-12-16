import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { createLocalTestRuntimePool } from '../src/db/postgres.ts';
import * as schema from '../src/db/schema.ts';
import { hashPassword } from '../src/security/password.ts';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(currentDir, '../..');

export const TEST_PASSWORDS = {
  alphaAdmin: 'AlphaAdmin#Hard1',
  alphaTeacher: 'AlphaTeacher#Hard2',
  betaAdmin: 'BetaAdmin#Hard3',
  betaTeacher: 'BetaTeacher#Hard4',
};

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function provisionAndSeedHardenedTestDb(): Promise<{
  adminPool: Pool;
  runtimePool: Pool;
  singleConnPool: Pool;
  testEnv: NodeJS.ProcessEnv;
}> {
  const host = process.env.PGHOST ?? '127.0.0.1';
  const port = process.env.PGPORT ?? '5432';
  const database = 'school_platform_hardened';

  // Admin setup connection used strictly by test harness for DDL/seeding & read-only assertions
  const adminPool = new Pool({
    host,
    port: Number(port),
    user: process.env.PGUSER ?? 'pgadmin',
    password: process.env.PGPASSWORD ?? 'pgadmin',
    database,
    max: 4,
    ssl: false,
  });

  // Apply idempotent SQL hardening scripts in case DB needs fresh rules
  const sqlFiles = [
    path.join(repoRoot, 'integration-hardening-poc/sql/0001_hardened_roles_rls.sql'),
    path.join(repoRoot, 'integration-hardening-poc/sql/0002_email_identity_and_security_logs.sql'),
    path.join(repoRoot, 'integration-hardening-poc/sql/0003_hardened_security_definer.sql'),
    path.join(repoRoot, 'integration-hardening-poc/sql/0004_atomic_rate_limiting.sql'),
  ];

  for (const file of sqlFiles) {
    const raw = fs.readFileSync(file, 'utf8');
    const statements = raw
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) {
      await adminPool.query(stmt);
    }
  }

  // Generate an ephemeral runtime password at test startup (zero hardcoded password in source!)
  const ephemeralRuntimePassword = crypto.randomBytes(24).toString('hex');
  await adminPool.query(
    `ALTER ROLE school_app_runtime WITH LOGIN PASSWORD ${quoteLiteral(ephemeralRuntimePassword)}`,
  );

  // Clean and seed deterministic data
  const adminDb = drizzle(adminPool, { schema });
  await adminPool.query(
    'TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits, public.app_security_audit_logs',
  );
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
  ]);

  const testEnv: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    TEST_PG_HOST: host,
    TEST_PG_PORT: port,
    TEST_PG_DATABASE: database,
    TEST_PG_APP_USER: 'school_app_runtime',
    TEST_PG_APP_PASSWORD: ephemeralRuntimePassword,
  };

  const runtimePool = createLocalTestRuntimePool(testEnv, { max: 16 });
  const singleConnPool = createLocalTestRuntimePool(testEnv, { max: 1 });

  return { adminPool, runtimePool, singleConnPool, testEnv };
}
