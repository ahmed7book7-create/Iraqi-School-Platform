import type { NextFunction, Request, Response } from 'express';
import type { Pool } from 'pg';
import { verifySessionTokenInDb } from '../db/postgres.ts';
import type { DrizzleTenantRepository } from '../repositories/drizzleTenantRepository.ts';
import { hashSessionToken } from '../security/session.ts';
import type { AuthenticatedContext, Role } from '../types.ts';

export interface AuthedRequest extends Request {
  auth?: AuthenticatedContext;
}

export function authenticateSession(
  pool: Pool,
  repo: DrizzleTenantRepository,
  nowFn: () => number = () => Date.now(),
) {
  return async (
    req: AuthedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
        return;
      }

      const rawToken = authHeader.slice('Bearer '.length).trim();
      if (!rawToken) {
        res.status(401).json({ error: 'Unauthorized: Empty bearer token' });
        return;
      }

      const tokenHash = hashSessionToken(rawToken);
      const verified = await verifySessionTokenInDb(pool, tokenHash);
      if (!verified) {
        res.status(401).json({ error: 'Unauthorized: Invalid session or membership' });
        return;
      }

      if (verified.revokedAt !== null) {
        res.status(401).json({ error: 'Unauthorized: Session has been revoked' });
        return;
      }

      const now = nowFn();
      if (now >= verified.expiresAt.getTime()) {
        await repo.recordAudit({
          institutionId: verified.institutionId,
          actorUserId: verified.userId,
          actorRole: verified.role,
          action: 'SESSION_EXPIRED',
          resource: `${req.method} ${req.originalUrl}`,
          outcome: 'DENIED',
          details: 'Expired session token rejected',
        });
        res.status(401).json({ error: 'Unauthorized: Session expired' });
        return;
      }

      // Context is resolved strictly from verified DB session + membership
      req.auth = {
        userId: verified.userId,
        email: verified.email,
        fullName: verified.fullName,
        institutionId: verified.institutionId,
        role: verified.role,
        sessionTokenHash: tokenHash,
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function enforceTenantIsolation(repo: DrizzleTenantRepository) {
  return async (
    req: AuthedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const auth = req.auth;
      if (!auth) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      const body = req.body as Record<string, unknown> | undefined;
      const candidates: Array<{ source: string; value: unknown }> = [
        { source: 'params.institutionId', value: req.params?.institutionId },
        { source: 'params.schoolId', value: req.params?.schoolId },
        { source: 'query.institutionId', value: req.query?.institutionId },
        { source: 'query.schoolId', value: req.query?.schoolId },
        { source: 'query.tenantId', value: req.query?.tenantId },
        { source: 'header.x-institution-id', value: req.headers['x-institution-id'] },
        { source: 'header.x-school-id', value: req.headers['x-school-id'] },
        { source: 'header.x-tenant-id', value: req.headers['x-tenant-id'] },
        { source: 'body.institutionId', value: body?.institutionId },
        { source: 'body.institution_id', value: body?.institution_id },
        { source: 'body.schoolId', value: body?.schoolId },
        { source: 'body.tenantId', value: body?.tenantId },
      ];

      for (const candidate of candidates) {
        if (candidate.value === undefined || candidate.value === null || candidate.value === '') {
          continue;
        }
        if (typeof candidate.value !== 'string' || candidate.value !== auth.institutionId) {
          const attempted =
            typeof candidate.value === 'string' ? candidate.value : String(candidate.value);
          await repo.recordAudit({
            institutionId: auth.institutionId,
            actorUserId: auth.userId,
            actorRole: auth.role,
            action: 'TENANT_ACCESS_DENIED',
            resource: `${req.method} ${req.originalUrl}`,
            outcome: 'DENIED',
            details: `Blocked cross-tenant attempt via ${candidate.source}: requested "${attempted}", allowed "${auth.institutionId}"`,
          });
          res.status(403).json({ error: 'Forbidden: Cross-tenant access denied' });
          return;
        }
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(
  allowedRoles: readonly Role[],
  repo: DrizzleTenantRepository,
) {
  return async (
    req: AuthedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const auth = req.auth;
      if (!auth) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if (!allowedRoles.includes(auth.role)) {
        await repo.recordAudit({
          institutionId: auth.institutionId,
          actorUserId: auth.userId,
          actorRole: auth.role,
          action: 'RBAC_DENIED',
          resource: `${req.method} ${req.originalUrl}`,
          outcome: 'DENIED',
          details: `Role "${auth.role}" attempted privileged action`,
        });
        res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
        return;
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
