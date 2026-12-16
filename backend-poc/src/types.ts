export type Role = 'school_admin' | 'teacher';

export interface School {
  id: string;
  code: string;
  name: string;
  sector: 'school';
}

export interface UserRecord {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string;
}

export interface Membership {
  userId: string;
  schoolId: string;
  role: Role;
}

export interface SessionRecord {
  tokenHash: string;
  userId: string;
  schoolId: string;
  role: Role;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
}

export interface StudentRecord {
  id: string;
  schoolId: string;
  studentNumber: string;
  fullName: string;
  grade: string;
  section: string;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export type AuditOutcome = 'SUCCESS' | 'DENIED';

export type AuditAction =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'SESSION_EXPIRED'
  | 'STUDENT_CREATED'
  | 'STUDENT_UPDATED'
  | 'STUDENT_DELETED'
  | 'RBAC_DENIED'
  | 'TENANT_ACCESS_DENIED';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorUserId: string | null;
  actorRole: Role | null;
  actorSchoolId: string | null;
  targetSchoolId: string | null;
  action: AuditAction;
  resource: string;
  outcome: AuditOutcome;
  details: string;
}

export interface AuthenticatedContext {
  userId: string;
  email: string;
  fullName: string;
  schoolId: string;
  role: Role;
  sessionTokenHash: string;
}

export interface DataRepository {
  findSchoolById(schoolId: string): School | undefined;
  findUserByEmail(email: string): UserRecord | undefined;
  findUserById(userId: string): UserRecord | undefined;
  findMembershipByUserId(userId: string): Membership | undefined;

  createSession(session: SessionRecord): void;
  findSessionByTokenHash(tokenHash: string): SessionRecord | undefined;
  revokeSession(tokenHash: string, revokedAt: number): boolean;

  listStudentsBySchool(schoolId: string): StudentRecord[];
  findStudentById(studentId: string): StudentRecord | undefined;
  findStudentBySchoolAndNumber(
    schoolId: string,
    studentNumber: string,
  ): StudentRecord | undefined;
  createStudent(student: StudentRecord): StudentRecord;
  updateStudent(
    studentId: string,
    schoolId: string,
    patch: Partial<Pick<StudentRecord, 'fullName' | 'grade' | 'section' | 'updatedAt'>>,
  ): StudentRecord | undefined;
  deleteStudent(studentId: string, schoolId: string): boolean;

  appendAuditLog(entry: AuditLogEntry): void;
  listAuditLogsBySchool(schoolId: string): AuditLogEntry[];
}
