export type Role = 'school_admin' | 'teacher';

export interface AuthenticatedContext {
  userId: string;
  email: string;
  fullName: string;
  institutionId: string;
  role: Role;
  sessionTokenHash: string;
}

export interface LoginLookupResult {
  userId: string;
  institutionId: string;
  email: string;
  passwordHash: string;
  role: Role;
}

export interface SessionVerificationResult {
  userId: string;
  institutionId: string;
  email: string;
  fullName: string;
  role: Role;
  expiresAt: Date;
  revokedAt: Date | null;
}

export type AuditOutcome = 'SUCCESS' | 'DENIED';

export type AuditAction =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILED'
  | 'LOGOUT'
  | 'SESSION_EXPIRED'
  | 'STUDENT_CREATED'
  | 'STUDENT_BATCH_CREATED'
  | 'STUDENT_UPDATED'
  | 'STUDENT_DELETED'
  | 'RBAC_DENIED'
  | 'TENANT_ACCESS_DENIED';

export type AppSecurityEventType =
  | 'UNKNOWN_EMAIL_LOGIN_FAILED'
  | 'LOGIN_RATE_LIMITED';
