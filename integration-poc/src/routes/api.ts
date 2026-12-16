import { Router, type NextFunction, type Response } from 'express';
import type { Pool } from 'pg';
import { extractPgErrorCode, lookupLoginByEmail } from '../db/postgres.ts';
import {
  authenticateSession,
  enforceTenantIsolation,
  requireRole,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { DrizzleTenantRepository } from '../repositories/drizzleTenantRepository.ts';
import { verifyPassword } from '../security/password.ts';
import { generateSessionToken, hashSessionToken } from '../security/session.ts';

export interface IntegrationRouterOptions {
  pool: Pool;
  sessionTtlMs?: number;
  nowFn?: () => number;
}

const DEFAULT_SESSION_TTL_MS = 60 * 60 * 1000;

export function createIntegrationRouter({
  pool,
  sessionTtlMs = DEFAULT_SESSION_TTL_MS,
  nowFn = () => Date.now(),
}: IntegrationRouterOptions): Router {
  const router = Router();
  const repo = new DrizzleTenantRepository(pool);
  const requireAuth = authenticateSession(pool, repo, nowFn);
  const isolateTenant = enforceTenantIsolation(repo);
  const requireSchoolAdmin = requireRole(['school_admin'], repo);

  // 1. Login
  router.post('/auth/login', async (req, res: Response, next: NextFunction) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      const email = typeof body?.email === 'string' ? body.email.trim() : '';
      const password = typeof body?.password === 'string' ? body.password : '';

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required' });
        return;
      }

      const candidate = await lookupLoginByEmail(pool, email);
      if (!candidate) {
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      if (!verifyPassword(password, candidate.passwordHash)) {
        await repo.recordAudit({
          institutionId: candidate.institutionId,
          actorUserId: candidate.userId,
          actorRole: candidate.role,
          action: 'LOGIN_FAILED',
          resource: 'POST /api/auth/login',
          outcome: 'DENIED',
          details: `Invalid password attempt for "${candidate.email}"`,
        });
        res.status(401).json({ error: 'Invalid email or password' });
        return;
      }

      const rawToken = generateSessionToken();
      const tokenHash = hashSessionToken(rawToken);
      const expiresAt = new Date(nowFn() + sessionTtlMs);

      await repo.createSessionAndAudit({
        tokenHash,
        institutionId: candidate.institutionId,
        userId: candidate.userId,
        role: candidate.role,
        expiresAt,
        email: candidate.email,
      });

      res.status(200).json({
        token: rawToken,
        expiresAt: expiresAt.toISOString(),
        user: {
          id: candidate.userId,
          email: candidate.email,
          fullName: candidate.fullName,
          institutionId: candidate.institutionId,
          role: candidate.role,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  // 2. Logout
  router.post('/auth/logout', requireAuth, async (req: AuthedRequest, res: Response, next: NextFunction) => {
    try {
      const auth = req.auth!;
      await repo.revokeSessionAndAudit({
        tokenHash: auth.sessionTokenHash,
        institutionId: auth.institutionId,
        userId: auth.userId,
        role: auth.role,
        email: auth.email,
        revokedAt: new Date(nowFn()),
      });
      res.status(200).json({ loggedOut: true });
    } catch (error) {
      next(error);
    }
  });

  // 3. Current Identity
  router.get('/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    const auth = req.auth!;
    res.status(200).json({
      user: {
        id: auth.userId,
        email: auth.email,
        fullName: auth.fullName,
        institutionId: auth.institutionId,
        role: auth.role,
      },
    });
  });

  // 4. Current Institution & Route-Param Institution
  router.get(
    '/institutions/current',
    requireAuth,
    isolateTenant,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const { institution, backendPid } = await repo.findCurrentInstitution(
          auth.institutionId,
        );
        if (!institution) {
          res.status(404).json({ error: 'Institution not found' });
          return;
        }
        res.status(200).json({ institution, backendPid });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/institutions/:institutionId',
    requireAuth,
    isolateTenant,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const { institution, backendPid } = await repo.findCurrentInstitution(
          auth.institutionId,
        );
        if (!institution) {
          res.status(404).json({ error: 'Institution not found' });
          return;
        }
        res.status(200).json({ institution, backendPid });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    '/institutions/:institutionId/students',
    requireAuth,
    isolateTenant,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const { students, backendPid } = await repo.listStudents(auth.institutionId);
        res.status(200).json({
          institutionId: auth.institutionId,
          backendPid,
          students,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  // 5. Students CRUD (Strictly Tenant-Isolated in PostgreSQL via RLS)
  router.get(
    '/students',
    requireAuth,
    isolateTenant,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const { students, backendPid } = await repo.listStudents(auth.institutionId);
        res.status(200).json({
          institutionId: auth.institutionId,
          backendPid,
          students,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    '/students',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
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

        const created = await repo.createStudent({
          institutionId: auth.institutionId,
          studentNumber,
          fullName,
          grade,
          section,
          actorUserId: auth.userId,
          actorRole: auth.role,
        });

        res.status(201).json({ student: created });
      } catch (error) {
        const code = extractPgErrorCode(error);
        if (code === '23505') {
          res.status(409).json({ error: 'Student number already exists in this institution' });
          return;
        }
        if (code === '42501') {
          res.status(403).json({ error: 'Forbidden by database row-level security' });
          return;
        }
        next(error);
      }
    },
  );

  router.post(
    '/students/batch',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const body = req.body as Record<string, unknown> | undefined;
        const rawItems = Array.isArray(body?.students) ? body.students : null;

        if (!rawItems || rawItems.length === 0) {
          res.status(400).json({ error: 'Validation error: students array is required' });
          return;
        }

        const items = rawItems.map((raw) => {
          const item = raw as Record<string, unknown>;
          return {
            studentNumber:
              typeof item?.studentNumber === 'string' ? item.studentNumber.trim() : '',
            fullName: typeof item?.fullName === 'string' ? item.fullName.trim() : '',
            grade: typeof item?.grade === 'string' ? item.grade.trim() : '',
            section: typeof item?.section === 'string' ? item.section.trim() : '',
          };
        });

        for (const item of items) {
          if (
            item.fullName.length < 3 ||
            item.studentNumber.length < 3 ||
            !item.grade ||
            !item.section
          ) {
            res.status(400).json({
              error: 'Validation error in batch item',
            });
            return;
          }
        }

        const created = await repo.createStudentsBatch(
          auth.institutionId,
          auth.userId,
          auth.role,
          items,
        );
        res.status(201).json({ students: created });
      } catch (error) {
        const code = extractPgErrorCode(error);
        if (code === '23505') {
          res.status(409).json({
            error: 'Duplicate student number in batch; transaction rolled back',
          });
          return;
        }
        if (code === '42501') {
          res.status(403).json({ error: 'Forbidden by database row-level security' });
          return;
        }
        next(error);
      }
    },
  );

  router.patch(
    '/students/:id',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const studentId = req.params.id;
        const body = req.body as Record<string, unknown> | undefined;

        const patch: { fullName?: string; grade?: string; section?: string } = {};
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

        const updated = await repo.updateStudent({
          studentId,
          institutionId: auth.institutionId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          ...patch,
        });

        if (!updated) {
          res.status(404).json({ error: 'Student not found in institution' });
          return;
        }

        res.status(200).json({ student: updated });
      } catch (error) {
        const code = extractPgErrorCode(error);
        if (code === '42501') {
          res.status(403).json({ error: 'Forbidden by database row-level security' });
          return;
        }
        next(error);
      }
    },
  );

  router.delete(
    '/students/:id',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const studentId = req.params.id;

        const deleted = await repo.deleteStudent({
          studentId,
          institutionId: auth.institutionId,
          actorUserId: auth.userId,
          actorRole: auth.role,
        });

        if (!deleted) {
          res.status(404).json({ error: 'Student not found in institution' });
          return;
        }

        res.status(200).json({ deleted: true, id: deleted.id });
      } catch (error) {
        const code = extractPgErrorCode(error);
        if (code === '42501') {
          res.status(403).json({ error: 'Forbidden by database row-level security' });
          return;
        }
        next(error);
      }
    },
  );

  // 6. Audit Logs (School Admin only, RLS-scoped to own institution)
  router.get(
    '/audit-logs',
    requireAuth,
    isolateTenant,
    requireSchoolAdmin,
    async (req: AuthedRequest, res: Response, next: NextFunction) => {
      try {
        const auth = req.auth!;
        const logs = await repo.listAuditLogs(auth.institutionId);
        res.status(200).json({
          institutionId: auth.institutionId,
          logs,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
