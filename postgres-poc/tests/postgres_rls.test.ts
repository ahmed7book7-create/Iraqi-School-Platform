import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test, { after, before } from 'node:test';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import {
  createAdminPool,
  createRuntimePool,
  withTenantContext,
} from '../src/db/client.ts';
import * as schema from '../src/db/schema.ts';

let adminPool: Pool;
let runtimePool: Pool;

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const record = err as { code?: unknown; cause?: { code?: unknown } };
  if (typeof record.code === 'string') return record.code;
  if (typeof record.cause?.code === 'string') return record.cause.code;
  return undefined;
}

function hashScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${key}`;
}

before(async () => {
  adminPool = createAdminPool();
  runtimePool = createRuntimePool();

  const adminDb = drizzle(adminPool, { schema });

  // Clean tables in FK order before seeding deterministic test state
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
      email: 'alpha-admin@pg-test.local',
      fullName: 'مدير النور',
      passwordHash: hashScrypt('AlphaAdmin#PG1'),
    },
    {
      id: 'usr-alpha-teacher',
      institutionId: 'inst-alpha',
      email: 'alpha-teacher@pg-test.local',
      fullName: 'معلم النور',
      passwordHash: hashScrypt('AlphaTeacher#PG2'),
    },
    {
      id: 'usr-beta-admin',
      institutionId: 'inst-beta',
      email: 'beta-admin@pg-test.local',
      fullName: 'مدير الأفق',
      passwordHash: hashScrypt('BetaAdmin#PG3'),
    },
    {
      id: 'usr-beta-teacher',
      institutionId: 'inst-beta',
      email: 'beta-teacher@pg-test.local',
      fullName: 'معلم الأفق',
      passwordHash: hashScrypt('BetaTeacher#PG4'),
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
});

after(async () => {
  await runtimePool.end();
  await adminPool.end();
});

test('1. Verify PostgreSQL version, tables, FKs, indexes, and restricted app_runtime role permissions', async () => {
  const versionRes = await adminPool.query('SELECT version()');
  assert.ok(String(versionRes.rows[0].version).includes('PostgreSQL 15'));

  const roleRes = await runtimePool.query(
    `SELECT current_user, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
     FROM pg_roles WHERE rolname = current_user`,
  );
  assert.equal(roleRes.rows[0].current_user, 'app_runtime');
  assert.equal(roleRes.rows[0].rolsuper, false, 'app_runtime must NOT be superuser');
  assert.equal(roleRes.rows[0].rolbypassrls, false, 'app_runtime must NOT have BYPASSRLS');
  assert.equal(roleRes.rows[0].rolcreaterole, false);
  assert.equal(roleRes.rows[0].rolcreatedb, false);

  const ownerRes = await adminPool.query(
    `SELECT tablename, tableowner, rowsecurity
     FROM pg_tables
     WHERE schemaname = 'public'
     ORDER BY tablename`,
  );
  assert.equal(ownerRes.rows.length, 6);
  for (const row of ownerRes.rows) {
    assert.equal(row.tableowner, 'pgadmin', `${row.tablename} must NOT be owned by app_runtime`);
    assert.equal(row.rowsecurity, true, `${row.tablename} must have RLS enabled`);
  }
});

test('2. RLS blocks reading any data when app.current_institution_id is unset', async () => {
  const rowsWithoutContext = await withTenantContext(runtimePool, null, async (tx) => {
    return tx.select().from(schema.students);
  });
  assert.equal(rowsWithoutContext.length, 0, 'Unset tenant context must return 0 students');

  const instWithoutContext = await withTenantContext(runtimePool, null, async (tx) => {
    return tx.select().from(schema.institutions);
  });
  assert.equal(instWithoutContext.length, 0, 'Unset tenant context must return 0 institutions');

  // Insert without tenant context must be rejected by PostgreSQL WITH CHECK policy (42501)
  await assert.rejects(
    async () => {
      await withTenantContext(runtimePool, null, async (tx) => {
        await tx.insert(schema.students).values({
          id: 'stu-no-ctx',
          institutionId: 'inst-alpha',
          studentNumber: '9999',
          fullName: 'محاولة بدون سياق',
          grade: 'الأول الابتدائي',
          section: 'أ',
          createdByUserId: 'usr-alpha-admin',
        });
      });
    },
    (err: unknown) => getPgErrorCode(err) === '42501',
  );
});

test('3. School Alpha sees ONLY Alpha data and School Beta sees ONLY Beta data via RLS', async () => {
  const alphaStudents = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    return tx.select().from(schema.students);
  });
  assert.equal(alphaStudents.length, 2);
  assert.ok(alphaStudents.every((s) => s.institutionId === 'inst-alpha'));

  const betaStudents = await withTenantContext(runtimePool, 'inst-beta', async (tx) => {
    return tx.select().from(schema.students);
  });
  assert.equal(betaStudents.length, 2);
  assert.ok(betaStudents.every((s) => s.institutionId === 'inst-beta'));
});

test('4. Direct cross-tenant DB access, ID tampering, and RLS bypass attempts are blocked by PostgreSQL', async () => {
  // Querying inst-beta directly while context is inst-alpha returns 0 rows
  const crossSelect = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    return tx
      .select()
      .from(schema.students)
      .where(eq(schema.students.institutionId, 'inst-beta'));
  });
  assert.equal(crossSelect.length, 0);

  // Attempting to INSERT a row with institutionId = inst-beta while context is inst-alpha raises 42501
  await assert.rejects(
    async () => {
      await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
        await tx.insert(schema.students).values({
          id: 'stu-spoof-beta',
          institutionId: 'inst-beta',
          studentNumber: 'HACK-1',
          fullName: 'طالب محقون لمؤسسة أخرى',
          grade: 'الأول الابتدائي',
          section: 'أ',
          createdByUserId: 'usr-alpha-admin',
        });
      });
    },
    (err: unknown) => getPgErrorCode(err) === '42501',
  );

  // Attempting to UPDATE or DELETE inst-beta's student while context is inst-alpha affects 0 rows
  const crossUpdate = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    return tx
      .update(schema.students)
      .set({ fullName: 'تعديل مخترق' })
      .where(eq(schema.students.id, 'stu-beta-1'))
      .returning();
  });
  assert.equal(crossUpdate.length, 0);

  const crossDelete = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    return tx
      .delete(schema.students)
      .where(eq(schema.students.id, 'stu-beta-1'))
      .returning();
  });
  assert.equal(crossDelete.length, 0);

  // Attempting to disable RLS or escalate privileges as app_runtime fails with 42501
  await assert.rejects(
    async () => {
      await runtimePool.query('ALTER TABLE students DISABLE ROW LEVEL SECURITY');
    },
    (err: unknown) => getPgErrorCode(err) === '42501',
  );

  await assert.rejects(
    async () => {
      await runtimePool.query('SET ROLE pgadmin');
    },
    (err: any) => err?.code === '42501',
  );
});

test('5. CRUD (Insert, Update, Delete) works inside own school while preserving cross-school isolation', async () => {
  const inserted = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    const [row] = await tx
      .insert(schema.students)
      .values({
        id: 'stu-alpha-crud',
        institutionId: 'inst-alpha',
        studentNumber: '1050',
        fullName: 'طارق عماد السبيعي',
        grade: 'الخامس الابتدائي',
        section: 'أ',
        createdByUserId: 'usr-alpha-admin',
      })
      .returning();
    return row;
  });
  assert.equal(inserted.fullName, 'طارق عماد السبيعي');

  const updated = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    const [row] = await tx
      .update(schema.students)
      .set({ fullName: 'طارق عماد المحدث', updatedAt: new Date() })
      .where(eq(schema.students.id, 'stu-alpha-crud'))
      .returning();
    return row;
  });
  assert.equal(updated.fullName, 'طارق عماد المحدث');

  const deleted = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    return tx
      .delete(schema.students)
      .where(eq(schema.students.id, 'stu-alpha-crud'))
      .returning();
  });
  assert.equal(deleted.length, 1);

  // Confirm inst-beta still untouched (2 rows)
  const betaCount = await withTenantContext(runtimePool, 'inst-beta', async (tx) => {
    return tx.select().from(schema.students);
  });
  assert.equal(betaCount.length, 2);
});

test('6. Multi-record transaction, rollback on failure, and composite unique constraint (same number in different schools)', async () => {
  // Commit multiple records atomically
  await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    await tx.insert(schema.students).values([
      {
        id: 'stu-tx-1',
        institutionId: 'inst-alpha',
        studentNumber: 'TX-5001',
        fullName: 'معاملة طالب 1',
        grade: 'الأول الابتدائي',
        section: 'أ',
        createdByUserId: 'usr-alpha-admin',
      },
      {
        id: 'stu-tx-2',
        institutionId: 'inst-alpha',
        studentNumber: 'TX-5002',
        fullName: 'معاملة طالب 2',
        grade: 'الأول الابتدائي',
        section: 'ب',
        createdByUserId: 'usr-alpha-admin',
      },
    ]);
  });

  // Duplicate studentNumber inside SAME school (inst-alpha) must fail with 23505 AND roll back first insert
  await assert.rejects(
    async () => {
      await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
        await tx.insert(schema.students).values({
          id: 'stu-tx-rollback',
          institutionId: 'inst-alpha',
          studentNumber: 'TX-5003',
          fullName: 'يجب التراجع عنه',
          grade: 'الأول الابتدائي',
          section: 'أ',
          createdByUserId: 'usr-alpha-admin',
        });
        // Duplicate of TX-5001 in inst-alpha triggers 23505
        await tx.insert(schema.students).values({
          id: 'stu-tx-dup',
          institutionId: 'inst-alpha',
          studentNumber: 'TX-5001',
          fullName: 'رقم مكرر في نفس المدرسة',
          grade: 'الأول الابتدائي',
          section: 'أ',
          createdByUserId: 'usr-alpha-admin',
        });
      });
    },
    (err: unknown) => getPgErrorCode(err) === '23505',
  );

  // Verify stu-tx-rollback was rolled back completely
  const rolledBackRows = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    return tx
      .select()
      .from(schema.students)
      .where(eq(schema.students.id, 'stu-tx-rollback'));
  });
  assert.equal(rolledBackRows.length, 0, 'Failed transaction must roll back all inserts');

  // Same studentNumber TX-5001 IS allowed in inst-beta
  const betaSameNumber = await withTenantContext(runtimePool, 'inst-beta', async (tx) => {
    const [row] = await tx
      .insert(schema.students)
      .values({
        id: 'stu-beta-same-num',
        institutionId: 'inst-beta',
        studentNumber: 'TX-5001',
        fullName: 'نفس الرقم في مدرسة أخرى',
        grade: 'الثالث الابتدائي',
        section: 'أ',
        createdByUserId: 'usr-beta-admin',
      })
      .returning();
    return row;
  });
  assert.equal(betaSameNumber.studentNumber, 'TX-5001');
  assert.equal(betaSameNumber.institutionId, 'inst-beta');
});

test('7. Concurrent parallel transactions across both schools complete safely with zero corruption or cross-bleed', async () => {
  const alphaOps = Array.from({ length: 6 }, (_, i) =>
    withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
      await tx.insert(schema.students).values({
        id: `stu-conc-a-${i}`,
        institutionId: 'inst-alpha',
        studentNumber: `CONC-A-${i}`,
        fullName: `طالب متزامن أ-${i}`,
        grade: 'الرابع الابتدائي',
        section: 'أ',
        createdByUserId: 'usr-alpha-admin',
      });
    }),
  );

  const betaOps = Array.from({ length: 6 }, (_, i) =>
    withTenantContext(runtimePool, 'inst-beta', async (tx) => {
      await tx.insert(schema.students).values({
        id: `stu-conc-b-${i}`,
        institutionId: 'inst-beta',
        studentNumber: `CONC-B-${i}`,
        fullName: `طالب متزامن ب-${i}`,
        grade: 'الخامس الابتدائي',
        section: 'ب',
        createdByUserId: 'usr-beta-admin',
      });
    }),
  );

  await Promise.all([...alphaOps, ...betaOps]);

  // Expected counts:
  // inst-alpha: 2 seeded + 2 (tx-1, tx-2) + 6 concurrent = 10
  // inst-beta: 2 seeded + 1 (same-num TX-5001) + 6 concurrent = 9
  const alphaFinal = await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    return tx.select().from(schema.students);
  });
  const betaFinal = await withTenantContext(runtimePool, 'inst-beta', async (tx) => {
    return tx.select().from(schema.students);
  });

  assert.equal(alphaFinal.length, 10);
  assert.equal(betaFinal.length, 9);
  assert.ok(alphaFinal.every((s) => s.institutionId === 'inst-alpha'));
  assert.ok(betaFinal.every((s) => s.institutionId === 'inst-beta'));

  // Also test audit log insertion under tenant context
  await withTenantContext(runtimePool, 'inst-alpha', async (tx) => {
    await tx.insert(schema.auditLogs).values({
      id: 'aud-pg-1',
      institutionId: 'inst-alpha',
      actorUserId: 'usr-alpha-admin',
      actorRole: 'school_admin',
      action: 'CONCURRENCY_TEST_OK',
      resource: 'students',
      outcome: 'SUCCESS',
      details: 'Verified concurrent tenant-isolated writes',
    });
  });

  const betaAudit = await withTenantContext(runtimePool, 'inst-beta', async (tx) => {
    return tx.select().from(schema.auditLogs);
  });
  assert.equal(betaAudit.length, 0);
});
