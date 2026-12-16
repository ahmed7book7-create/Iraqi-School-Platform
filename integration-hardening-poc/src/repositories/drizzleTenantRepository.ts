import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import { withTenantContext } from '../db/postgres.ts';
import * as schema from '../db/schema.ts';
import type { AuditAction, AuditOutcome, Role } from '../types.ts';

export interface AuditInput {
  institutionId: string;
  actorUserId: string | null;
  actorRole: Role | null;
  action: AuditAction;
  resource: string;
  outcome: AuditOutcome;
  details: string;
}

export interface CreateStudentInput {
  institutionId: string;
  studentNumber: string;
  fullName: string;
  grade: string;
  section: string;
  actorUserId: string;
  actorRole: Role;
}

export interface UpdateStudentInput {
  studentId: string;
  institutionId: string;
  actorUserId: string;
  actorRole: Role;
  fullName?: string;
  grade?: string;
  section?: string;
}

export class DrizzleTenantRepository {
  constructor(private readonly pool: Pool) {}

  async createSessionAndAudit(input: {
    tokenHash: string;
    institutionId: string;
    userId: string;
    role: Role;
    expiresAt: Date;
    email: string;
  }): Promise<{ fullName: string }> {
    return withTenantContext(this.pool, input.institutionId, async (tx) => {
      const [userRow] = await tx
        .select({ fullName: schema.users.fullName })
        .from(schema.users)
        .where(eq(schema.users.id, input.userId));

      await tx.insert(schema.sessions).values({
        tokenHash: input.tokenHash,
        institutionId: input.institutionId,
        userId: input.userId,
        role: input.role,
        expiresAt: input.expiresAt,
      });

      await tx.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        institutionId: input.institutionId,
        actorUserId: input.userId,
        actorRole: input.role,
        action: 'LOGIN_SUCCESS',
        resource: 'POST /api/auth/login',
        outcome: 'SUCCESS',
        details: `Authenticated user "${input.email}"`,
      });

      return { fullName: userRow?.fullName ?? input.email };
    });
  }

  async revokeSessionAndAudit(input: {
    tokenHash: string;
    institutionId: string;
    userId: string;
    role: Role;
    email: string;
    revokedAt: Date;
  }): Promise<void> {
    await withTenantContext(this.pool, input.institutionId, async (tx) => {
      await tx
        .update(schema.sessions)
        .set({ revokedAt: input.revokedAt })
        .where(eq(schema.sessions.tokenHash, input.tokenHash));

      await tx.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        institutionId: input.institutionId,
        actorUserId: input.userId,
        actorRole: input.role,
        action: 'LOGOUT',
        resource: 'POST /api/auth/logout',
        outcome: 'SUCCESS',
        details: `Revoked session for "${input.email}"`,
      });
    });
  }

  async recordAudit(input: AuditInput): Promise<void> {
    await withTenantContext(this.pool, input.institutionId, async (tx) => {
      await tx.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        action: input.action,
        resource: input.resource,
        outcome: input.outcome,
        details: input.details,
      });
    });
  }

  async findCurrentInstitution(institutionId: string) {
    return withTenantContext(this.pool, institutionId, async (tx, backendPid) => {
      const rows = await tx
        .select()
        .from(schema.institutions)
        .where(eq(schema.institutions.id, institutionId))
        .limit(1);
      return { institution: rows[0] ?? null, backendPid };
    });
  }

  async listStudents(institutionId: string) {
    return withTenantContext(this.pool, institutionId, async (tx, backendPid) => {
      const students = await tx
        .select()
        .from(schema.students)
        .orderBy(desc(schema.students.createdAt));
      return { students, backendPid };
    });
  }

  async createStudent(input: CreateStudentInput) {
    return withTenantContext(this.pool, input.institutionId, async (tx) => {
      const [created] = await tx
        .insert(schema.students)
        .values({
          id: `stu-${crypto.randomUUID().slice(0, 8)}`,
          institutionId: input.institutionId,
          studentNumber: input.studentNumber,
          fullName: input.fullName,
          grade: input.grade,
          section: input.section,
          createdByUserId: input.actorUserId,
        })
        .returning();

      await tx.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        action: 'STUDENT_CREATED',
        resource: `POST /api/students/${created.id}`,
        outcome: 'SUCCESS',
        details: `Created student "${created.fullName}" (${created.studentNumber})`,
      });

      return created;
    });
  }

  async createStudentsBatch(
    institutionId: string,
    actorUserId: string,
    actorRole: Role,
    items: Array<{ studentNumber: string; fullName: string; grade: string; section: string }>,
  ) {
    return withTenantContext(this.pool, institutionId, async (tx) => {
      const inserted = [];
      for (const item of items) {
        const [row] = await tx
          .insert(schema.students)
          .values({
            id: `stu-${crypto.randomUUID().slice(0, 8)}`,
            institutionId,
            studentNumber: item.studentNumber,
            fullName: item.fullName,
            grade: item.grade,
            section: item.section,
            createdByUserId: actorUserId,
          })
          .returning();
        inserted.push(row);
      }

      await tx.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        institutionId,
        actorUserId,
        actorRole,
        action: 'STUDENT_BATCH_CREATED',
        resource: 'POST /api/students/batch',
        outcome: 'SUCCESS',
        details: `Created ${inserted.length} students atomically`,
      });

      return inserted;
    });
  }

  async updateStudent(input: UpdateStudentInput) {
    return withTenantContext(this.pool, input.institutionId, async (tx) => {
      const updateFields: {
        fullName?: string;
        grade?: string;
        section?: string;
        updatedAt: Date;
      } = { updatedAt: new Date() };

      if (input.fullName !== undefined) updateFields.fullName = input.fullName;
      if (input.grade !== undefined) updateFields.grade = input.grade;
      if (input.section !== undefined) updateFields.section = input.section;

      const [updated] = await tx
        .update(schema.students)
        .set(updateFields)
        .where(eq(schema.students.id, input.studentId))
        .returning();

      if (!updated) {
        return null;
      }

      await tx.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        action: 'STUDENT_UPDATED',
        resource: `PATCH /api/students/${input.studentId}`,
        outcome: 'SUCCESS',
        details: `Updated student "${updated.fullName}"`,
      });

      return updated;
    });
  }

  async deleteStudent(input: {
    studentId: string;
    institutionId: string;
    actorUserId: string;
    actorRole: Role;
  }) {
    return withTenantContext(this.pool, input.institutionId, async (tx) => {
      const [deleted] = await tx
        .delete(schema.students)
        .where(eq(schema.students.id, input.studentId))
        .returning();

      if (!deleted) {
        return null;
      }

      await tx.insert(schema.auditLogs).values({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        institutionId: input.institutionId,
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        action: 'STUDENT_DELETED',
        resource: `DELETE /api/students/${input.studentId}`,
        outcome: 'SUCCESS',
        details: `Deleted student "${deleted.fullName}" (${deleted.studentNumber})`,
      });

      return deleted;
    });
  }

  async listAuditLogs(institutionId: string) {
    return withTenantContext(this.pool, institutionId, async (tx) => {
      return tx
        .select()
        .from(schema.auditLogs)
        .orderBy(desc(schema.auditLogs.createdAt));
    });
  }
}
