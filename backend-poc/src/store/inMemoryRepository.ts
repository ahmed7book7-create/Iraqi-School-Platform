import { hashPassword } from '../security/password.ts';
import type {
  AuditLogEntry,
  DataRepository,
  Membership,
  School,
  SessionRecord,
  StudentRecord,
  UserRecord,
} from '../types.ts';

export interface SeedCredentials {
  alphaAdminPassword: string;
  alphaTeacherPassword: string;
  betaAdminPassword: string;
  betaTeacherPassword: string;
}

/**
 * مستودع بيانات مؤقت في الذاكرة (In-Memory) لأغراض اختبار PoC فقط.
 * لا يُستخدم كقاعدة بيانات دائمة، ويمكن استبداله بـ Drizzle/PostgreSQL عبر نفس واجهة DataRepository.
 */
export class InMemoryRepository implements DataRepository {
  private schools = new Map<string, School>();
  private usersById = new Map<string, UserRecord>();
  private usersByEmail = new Map<string, UserRecord>();
  private membershipsByUserId = new Map<string, Membership>();
  private sessionsByTokenHash = new Map<string, SessionRecord>();
  private studentsById = new Map<string, StudentRecord>();
  private auditLogs: AuditLogEntry[] = [];

  constructor(credentials: SeedCredentials) {
    this.seed(credentials);
  }

  private seed(credentials: SeedCredentials): void {
    const schoolAlpha: School = {
      id: 'school-alpha',
      code: 'ALPHA',
      name: 'مدرسة النور الابتدائية (تجريبية)',
      sector: 'school',
    };
    const schoolBeta: School = {
      id: 'school-beta',
      code: 'BETA',
      name: 'مدرسة الأفق النموذجية (تجريبية)',
      sector: 'school',
    };

    this.schools.set(schoolAlpha.id, schoolAlpha);
    this.schools.set(schoolBeta.id, schoolBeta);

    const demoUsers: Array<{ user: UserRecord; membership: Membership }> = [
      {
        user: {
          id: 'usr-alpha-admin',
          email: 'alpha-admin@school-poc.test',
          fullName: 'مدير مدرسة النور (تجريبي)',
          passwordHash: hashPassword(credentials.alphaAdminPassword),
        },
        membership: {
          userId: 'usr-alpha-admin',
          schoolId: 'school-alpha',
          role: 'school_admin',
        },
      },
      {
        user: {
          id: 'usr-alpha-teacher',
          email: 'alpha-teacher@school-poc.test',
          fullName: 'معلم مدرسة النور (تجريبي)',
          passwordHash: hashPassword(credentials.alphaTeacherPassword),
        },
        membership: {
          userId: 'usr-alpha-teacher',
          schoolId: 'school-alpha',
          role: 'teacher',
        },
      },
      {
        user: {
          id: 'usr-beta-admin',
          email: 'beta-admin@school-poc.test',
          fullName: 'مدير مدرسة الأفق (تجريبي)',
          passwordHash: hashPassword(credentials.betaAdminPassword),
        },
        membership: {
          userId: 'usr-beta-admin',
          schoolId: 'school-beta',
          role: 'school_admin',
        },
      },
      {
        user: {
          id: 'usr-beta-teacher',
          email: 'beta-teacher@school-poc.test',
          fullName: 'معلم مدرسة الأفق (تجريبي)',
          passwordHash: hashPassword(credentials.betaTeacherPassword),
        },
        membership: {
          userId: 'usr-beta-teacher',
          schoolId: 'school-beta',
          role: 'teacher',
        },
      },
    ];

    for (const item of demoUsers) {
      this.usersById.set(item.user.id, item.user);
      this.usersByEmail.set(item.user.email.toLowerCase(), item.user);
      this.membershipsByUserId.set(item.user.id, item.membership);
    }

    const nowIso = '2026-09-01T08:00:00.000Z';
    const initialStudents: StudentRecord[] = [
      {
        id: 'stu-alpha-1',
        schoolId: 'school-alpha',
        studentNumber: 'A-1001',
        fullName: 'أحمد سامي (طالب النور)',
        grade: 'الأول الابتدائي',
        section: 'أ',
        createdByUserId: 'usr-alpha-admin',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'stu-alpha-2',
        schoolId: 'school-alpha',
        studentNumber: 'A-1002',
        fullName: 'سارة عادل (طالبة النور)',
        grade: 'الثاني الابتدائي',
        section: 'ب',
        createdByUserId: 'usr-alpha-admin',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'stu-beta-1',
        schoolId: 'school-beta',
        studentNumber: 'B-2001',
        fullName: 'يوسف طارق (طالب الأفق)',
        grade: 'الثالث الابتدائي',
        section: 'أ',
        createdByUserId: 'usr-beta-admin',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'stu-beta-2',
        schoolId: 'school-beta',
        studentNumber: 'B-2002',
        fullName: 'مريم ناصر (طالبة الأفق)',
        grade: 'الرابع الابتدائي',
        section: 'ج',
        createdByUserId: 'usr-beta-admin',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ];

    for (const student of initialStudents) {
      this.studentsById.set(student.id, student);
    }
  }

  findSchoolById(schoolId: string): School | undefined {
    return this.schools.get(schoolId);
  }

  findUserByEmail(email: string): UserRecord | undefined {
    return this.usersByEmail.get(email.trim().toLowerCase());
  }

  findUserById(userId: string): UserRecord | undefined {
    return this.usersById.get(userId);
  }

  findMembershipByUserId(userId: string): Membership | undefined {
    return this.membershipsByUserId.get(userId);
  }

  createSession(session: SessionRecord): void {
    this.sessionsByTokenHash.set(session.tokenHash, { ...session });
  }

  findSessionByTokenHash(tokenHash: string): SessionRecord | undefined {
    return this.sessionsByTokenHash.get(tokenHash);
  }

  revokeSession(tokenHash: string, revokedAt: number): boolean {
    const existing = this.sessionsByTokenHash.get(tokenHash);
    if (!existing) {
      return false;
    }
    existing.revokedAt = revokedAt;
    return true;
  }

  listStudentsBySchool(schoolId: string): StudentRecord[] {
    return Array.from(this.studentsById.values())
      .filter((student) => student.schoolId === schoolId)
      .map((student) => ({ ...student }));
  }

  findStudentById(studentId: string): StudentRecord | undefined {
    const found = this.studentsById.get(studentId);
    return found ? { ...found } : undefined;
  }

  findStudentBySchoolAndNumber(
    schoolId: string,
    studentNumber: string,
  ): StudentRecord | undefined {
    const normalized = studentNumber.trim().toLowerCase();
    for (const student of this.studentsById.values()) {
      if (
        student.schoolId === schoolId &&
        student.studentNumber.trim().toLowerCase() === normalized
      ) {
        return { ...student };
      }
    }
    return undefined;
  }

  createStudent(student: StudentRecord): StudentRecord {
    const copy = { ...student };
    this.studentsById.set(copy.id, copy);
    return { ...copy };
  }

  updateStudent(
    studentId: string,
    schoolId: string,
    patch: Partial<Pick<StudentRecord, 'fullName' | 'grade' | 'section' | 'updatedAt'>>,
  ): StudentRecord | undefined {
    const existing = this.studentsById.get(studentId);
    if (!existing || existing.schoolId !== schoolId) {
      return undefined;
    }
    const updated: StudentRecord = {
      ...existing,
      ...patch,
      schoolId: existing.schoolId,
    };
    this.studentsById.set(studentId, updated);
    return { ...updated };
  }

  deleteStudent(studentId: string, schoolId: string): boolean {
    const existing = this.studentsById.get(studentId);
    if (!existing || existing.schoolId !== schoolId) {
      return false;
    }
    return this.studentsById.delete(studentId);
  }

  appendAuditLog(entry: AuditLogEntry): void {
    this.auditLogs.push({ ...entry });
  }

  listAuditLogsBySchool(schoolId: string): AuditLogEntry[] {
    return this.auditLogs
      .filter(
        (entry) =>
          entry.actorSchoolId === schoolId || entry.targetSchoolId === schoolId,
      )
      .map((entry) => ({ ...entry }));
  }
}
