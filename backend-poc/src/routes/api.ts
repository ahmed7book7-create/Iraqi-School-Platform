import crypto from 'node:crypto';
import { Router, type Response } from 'express';
import {
  authenticateSession,
  enforceTenantIsolation,
  requireRole,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { verifyPassword } from '../security/password.ts';
import { generateSessionToken, hashSessionToken } from '../security/session.ts';
import type { DataRepository } from '../types.ts';

export interface ApiRouterOptions {
  repo: DataRepository;
  sessionTtlMs?: number;
  nowFn?: () => number;
}

const DEFAULT_SESSION_TTL_MS = 60 * 60 * 1000;

export function createApiRouter({
  repo,
  sessionTtlMs = DEFAULT_SESSION_TTL_MS,
  nowFn = () => Date.now(),
}: ApiRouterOptions): Router {
  const router = Router();
  const requireAuth = authenticateSession(repo, nowFn);
  const isolateTenant = enforceTenantIsolation(repo, nowFn);
  const requireSchoolAdmin = requireRole(['school_admin'], repo, nowFn);

  // 1. Authentication Routes
  router.post('/auth/login', (req, res: Response) => {
    const body = req.body as Record<string, unknown> | undefined;
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';

    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const user = repo.findUserByEmail(email);
    const membership = user ? repo.findMembershipByUserId(user.id) : undefined;
    const now = nowFn();

    if (!user || !membership || !verifyPassword(password, user.passwordHash)) {
      repo.appendAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date(now).toISOString(),
        actorUserId: user?.id ?? null,
        actorRole: membership?.role ?? null,
        actorSchoolId: membership?.schoolId ?? null,
        targetSchoolId: membership?.schoolId ?? null,
        action: 'LOGIN_FAILED',
        resource: 'POST /api/auth/login',
        outcome: 'DENIED',
        details: `Failed login attempt for email "${email}"`,
      });
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = now + sessionTtlMs;

    repo.createSession({
      tokenHash,
      userId: user.id,
      schoolId: membership.schoolId,
      role: membership.role,
      createdAt: now,
      expiresAt,
    });

    repo.appendAuditLog({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date(now).toISOString(),
      actorUserId: user.id,
      actorRole: membership.role,
      actorSchoolId: membership.schoolId,
      targetSchoolId: membership.schoolId,
      action: 'LOGIN_SUCCESS',
      resource: 'POST /api/auth/login',
      outcome: 'SUCCESS',
      details: `User "${user.email}" authenticated for school "${membership.schoolId}"`,
    });

    res.status(200).json({
      token: rawToken,
      expiresAt: new Date(expiresAt).toISOString(),
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        schoolId: membership.schoolId,
        role: membership.role,
      },
    });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    const auth = req.auth!;
    const now = nowFn();
    repo.revokeSession(auth.sessionTokenHash, now);

    repo.appendAuditLog({
      id: `aud-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date(now).toISOString(),
      actorUserId: auth.userId,
      actorRole: auth.role,
      actorSchoolId: auth.schoolId,
      targetSchoolId: auth.schoolId,
      action: 'LOGOUT',
      resource: 'POST /api/auth/logout',
      outcome: 'SUCCESS',
      details: `Session revoked for user "${auth.email}"`,
    });

    res.status(200).json({ loggedOut: true });
  });

  router.get('/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const auth = req.auth!;
    res.status(200).json({
      user: {
        id: auth.userId,
        email: auth.email,
        fullName: auth.fullName,
        schoolId: auth.schoolId,
        role: auth.role,
      },
    });
  });

  // 2. Institution (School) Routes
  router.get('/schools/current', requireAuth, isolateTenant, (req: AuthedRequest, res: Response) => {
    const auth = req.auth!;
    const school = repo.findSchoolById(auth.schoolId);
    if (!school) {
      res.status(404).json({ error: 'School not found' });
      return;
    }
    res.status(200).json({ school });
  });

  router.get('/schools/:schoolId', requireAuth, isolateTenant, (req: AuthedRequest, res: Response) => {
    const auth = req.auth!;
    const school = repo.findSchoolById(auth.schoolId);
    if (!school) {
      res.status(404).json({ error: 'School not found' });
      return;
    }
    res.status(200).json({ school });
  });

  router.get(
    '/schools/:schoolId/students',
    requireAuth,
    isolateTenant,
    (req: AuthedRequest, res: Response) => {
      const auth = req.auth!;
      const students = repo.listStudentsBySchool(auth.schoolId);
      res.status(200).json({
        schoolId: auth.schoolId,
        students,
      });
    },
  );

  // 3. Student Routes (Strictly scoped by req.auth.schoolId)
  router.get('/students', requireAuth, isolateTenant, (req: AuthedRequest, res: Response) => {
    const auth = req.auth!;
    const students = repo.listStudentsBySchool(auth.schoolId);
    res.status(200).json({
      schoolId: auth.schoolId,
      students,
    });
  });

  router.post(
    '/students',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    (req: AuthedRequest, res: Response) => {
      const auth = req.auth!;
      const body = req.body as Record<string, unknown> | undefined;

      const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';
      const studentNumber =
        typeof body?.studentNumber === 'string' ? body.studentNumber.trim() : '';
      const grade = typeof body?.grade === 'string' ? body.grade.trim() : '';
      const section = typeof body?.section === 'string' ? body.section.trim() : '';

      if (fullName.length < 3 || studentNumber.length < 3 || !grade || !section) {
        res.status(400).json({
          error: 'Validation error: fullName, studentNumber, grade, and section are required',
        });
        return;
      }

      if (repo.findStudentBySchoolAndNumber(auth.schoolId, studentNumber)) {
        res.status(409).json({
          error: 'Student number already exists in this school',
        });
        return;
      }

      const nowIso = new Date(nowFn()).toISOString();
      const created = repo.createStudent({
        id: `stu-${crypto.randomUUID().slice(0, 8)}`,
        // Critical: schoolId always comes from server-verified membership, never req.body
        schoolId: auth.schoolId,
        studentNumber,
        fullName,
        grade,
        section,
        createdByUserId: auth.userId,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      repo.appendAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: nowIso,
        actorUserId: auth.userId,
        actorRole: auth.role,
        actorSchoolId: auth.schoolId,
        targetSchoolId: auth.schoolId,
        action: 'STUDENT_CREATED',
        resource: `POST /api/students/${created.id}`,
        outcome: 'SUCCESS',
        details: `Created student "${created.fullName}" (${created.studentNumber})`,
      });

      res.status(201).json({ student: created });
    },
  );

  router.patch(
    '/students/:id',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    (req: AuthedRequest, res: Response) => {
      const auth = req.auth!;
      const studentId = req.params.id;
      const existing = repo.findStudentById(studentId);

      if (!existing) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      if (existing.schoolId !== auth.schoolId) {
        repo.appendAuditLog({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date(nowFn()).toISOString(),
          actorUserId: auth.userId,
          actorRole: auth.role,
          actorSchoolId: auth.schoolId,
          targetSchoolId: existing.schoolId,
          action: 'TENANT_ACCESS_DENIED',
          resource: `PATCH /api/students/${studentId}`,
          outcome: 'DENIED',
          details: `Blocked cross-tenant student update attempt on "${studentId}"`,
        });
        res.status(403).json({ error: 'Forbidden: Cross-tenant access denied' });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      const patch: { fullName?: string; grade?: string; section?: string; updatedAt: string } = {
        updatedAt: new Date(nowFn()).toISOString(),
      };

      if (body?.fullName !== undefined) {
        if (typeof body.fullName !== 'string' || body.fullName.trim().length < 3) {
          res.status(400).json({ error: 'Invalid fullName' });
          return;
        }
        patch.fullName = body.fullName.trim();
      }
      if (body?.grade !== undefined) {
        if (typeof body.grade !== 'string' || !body.grade.trim()) {
          res.status(400).json({ error: 'Invalid grade' });
          return;
        }
        patch.grade = body.grade.trim();
      }
      if (body?.section !== undefined) {
        if (typeof body.section !== 'string' || !body.section.trim()) {
          res.status(400).json({ error: 'Invalid section' });
          return;
        }
        patch.section = body.section.trim();
      }

      const updated = repo.updateStudent(studentId, auth.schoolId, patch);
      if (!updated) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      repo.appendAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: patch.updatedAt,
        actorUserId: auth.userId,
        actorRole: auth.role,
        actorSchoolId: auth.schoolId,
        targetSchoolId: auth.schoolId,
        action: 'STUDENT_UPDATED',
        resource: `PATCH /api/students/${studentId}`,
        outcome: 'SUCCESS',
        details: `Updated student "${updated.fullName}"`,
      });

      res.status(200).json({ student: updated });
    },
  );

  router.delete(
    '/students/:id',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    (req: AuthedRequest, res: Response) => {
      const auth = req.auth!;
      const studentId = req.params.id;
      const existing = repo.findStudentById(studentId);

      if (!existing) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      if (existing.schoolId !== auth.schoolId) {
        repo.appendAuditLog({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date(nowFn()).toISOString(),
          actorUserId: auth.userId,
          actorRole: auth.role,
          actorSchoolId: auth.schoolId,
          targetSchoolId: existing.schoolId,
          action: 'TENANT_ACCESS_DENIED',
          resource: `DELETE /api/students/${studentId}`,
          outcome: 'DENIED',
          details: `Blocked cross-tenant student deletion attempt on "${studentId}"`,
        });
        res.status(403).json({ error: 'Forbidden: Cross-tenant access denied' });
        return;
      }

      const deleted = repo.deleteStudent(studentId, auth.schoolId);
      if (!deleted) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }

      repo.appendAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date(nowFn()).toISOString(),
        actorUserId: auth.userId,
        actorRole: auth.role,
        actorSchoolId: auth.schoolId,
        targetSchoolId: auth.schoolId,
        action: 'STUDENT_DELETED',
        resource: `DELETE /api/students/${studentId}`,
        outcome: 'SUCCESS',
        details: `Deleted student "${existing.fullName}" (${existing.studentNumber})`,
      });

      res.status(200).json({ deleted: true, id: studentId });
    },
  );

  // 4. Audit Log Route (School Admin only, scoped to own school)
  router.get(
    '/audit-logs',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    (req: AuthedRequest, res: Response) => {
      const auth = req.auth!;
      const logs = repo.listAuditLogsBySchool(auth.schoolId);
      res.status(200).json({
        schoolId: auth.schoolId,
        logs,
      });
    },
  );

  return router;
}
