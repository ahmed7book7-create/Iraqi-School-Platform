import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const institutions = pgTable('institutions', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  sector: text('sector').notNull().default('school'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'cascade' }),
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('idx_users_institution_id').on(table.institutionId)],
);

export const memberships = pgTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_memberships_institution_user').on(
      table.institutionId,
      table.userId,
    ),
    index('idx_memberships_user_id').on(table.userId),
  ],
);

export const sessions = pgTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_sessions_institution_id').on(table.institutionId),
    index('idx_sessions_user_id').on(table.userId),
  ],
);

export const students = pgTable(
  'students',
  {
    id: text('id').primaryKey(),
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'cascade' }),
    studentNumber: text('student_number').notNull(),
    fullName: text('full_name').notNull(),
    grade: text('grade').notNull(),
    section: text('section').notNull(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_students_institution_number').on(
      table.institutionId,
      table.studentNumber,
    ),
    index('idx_students_institution_id').on(table.institutionId),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    institutionId: text('institution_id')
      .notNull()
      .references(() => institutions.id, { onDelete: 'cascade' }),
    actorUserId: text('actor_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    resource: text('resource').notNull(),
    outcome: text('outcome').notNull(),
    details: text('details').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_logs_institution_created').on(
      table.institutionId,
      table.createdAt,
    ),
  ],
);

/**
 * سجل أمني على مستوى التطبيق منفصل كلياً عن جدول audit_logs الخاص بالمدارس.
 * لا يحتوي على institution_id فلا يُنسب أي حدث غير معروف الهوية إلى أي مدرسة.
 */
export const appSecurityAuditLogs = pgTable(
  'app_security_audit_logs',
  {
    id: text('id').primaryKey(),
    eventType: text('event_type').notNull(),
    attemptedEmailMasked: text('attempted_email_masked').notNull(),
    attemptedEmailSha256: text('attempted_email_sha256').notNull(),
    clientIp: text('client_ip').notNull(),
    outcome: text('outcome').notNull().default('DENIED'),
    details: text('details').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_app_security_audit_logs_created').on(table.createdAt),
    index('idx_app_security_audit_logs_event').on(table.eventType, table.createdAt),
  ],
);
