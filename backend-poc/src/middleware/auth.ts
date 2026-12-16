import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { hashSessionToken } from '../security/session.ts';
import type { AuthenticatedContext, DataRepository, Role } from '../types.ts';

export interface AuthedRequest extends Request {
  auth?: AuthenticatedContext;
}

export function authenticateSession(
  repo: DataRepository,
  nowFn: () => number = () => Date.now(),
) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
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
    const session = repo.findSessionByTokenHash(tokenHash);
    if (!session) {
      res.status(401).json({ error: 'Unauthorized: Invalid session' });
      return;
    }

    if (session.revokedAt !== undefined) {
      res.status(401).json({ error: 'Unauthorized: Session has been revoked' });
      return;
    }

    const now = nowFn();
    if (now >= session.expiresAt) {
      repo.appendAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date(now).toISOString(),
        actorUserId: session.userId,
        actorRole: session.role,
        actorSchoolId: session.schoolId,
        targetSchoolId: session.schoolId,
        action: 'SESSION_EXPIRED',
        resource: req.originalUrl,
        outcome: 'DENIED',
        details: 'Expired session token rejected by server',
      });
      res.status(401).json({ error: 'Unauthorized: Session expired' });
      return;
    }

    const user = repo.findUserById(session.userId);
    const membership = repo.findMembershipByUserId(session.userId);
    if (!user || !membership) {
      res.status(401).json({ error: 'Unauthorized: Account or membership not found' });
      return;
    }

    // Always resolve schoolId and role from server-side verified membership, never from client input
    req.auth = {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      schoolId: membership.schoolId,
      role: membership.role,
      sessionTokenHash: tokenHash,
    };

    next();
  };
}

export function requireRole(
  allowedRoles: readonly Role[],
  repo: DataRepository,
  nowFn: () => number = () => Date.now(),
) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    if (!allowedRoles.includes(auth.role)) {
      repo.appendAuditLog({
        id: `aud-${crypto.randomUUID().slice(0, 8)}`,
        timestamp: new Date(nowFn()).toISOString(),
        actorUserId: auth.userId,
        actorRole: auth.role,
        actorSchoolId: auth.schoolId,
        targetSchoolId: auth.schoolId,
        action: 'RBAC_DENIED',
        resource: `${req.method} ${req.originalUrl}`,
        outcome: 'DENIED',
        details: `Role "${auth.role}" attempted action requiring [${allowedRoles.join(', ')}]`,
      });
      res.status(403).json({
        error: 'Forbidden: Insufficient role permissions',
      });
      return;
    }

    next();
  };
}

/**
 * يتحقق من أي محاولة لتمرير معرف مؤسسة مختلف عبر URL أو Query أو Body أو Header،
 * ويرفضها مع تسجيل محاولة الاختراق في سجل التدقيق.
 */
export function enforceTenantIsolation(
  repo: DataRepository,
  nowFn: () => number = () => Date.now(),
) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const candidates: Array<{ source: string; value: unknown }> = [
      { source: 'params.schoolId', value: req.params?.schoolId },
      { source: 'query.schoolId', value: req.query?.schoolId },
      { source: 'query.tenantId', value: req.query?.tenantId },
      { source: 'header.x-school-id', value: req.headers['x-school-id'] },
      { source: 'header.x-tenant-id', value: req.headers['x-tenant-id'] },
      { source: 'body.schoolId', value: (req.body as Record<string, unknown> | undefined)?.schoolId },
      { source: 'body.tenantId', value: (req.body as Record<string, unknown> | undefined)?.tenantId },
    ];

    for (const candidate of candidates) {
      if (candidate.value === undefined || candidate.value === null || candidate.value === '') {
        continue;
      }
      if (typeof candidate.value !== 'string' || candidate.value !== auth.schoolId) {
        const attemptedTarget =
          typeof candidate.value === 'string' ? candidate.value : String(candidate.value);
        repo.appendAuditLog({
          id: `aud-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: new Date(nowFn()).toISOString(),
          actorUserId: auth.userId,
          actorRole: auth.role,
          actorSchoolId: auth.schoolId,
          targetSchoolId: attemptedTarget,
          action: 'TENANT_ACCESS_DENIED',
          resource: `${req.method} ${req.originalUrl}`,
          outcome: 'DENIED',
          details: `Cross-tenant identifier mismatch via ${candidate.source}: attempted "${attemptedTarget}", allowed "${auth.schoolId}"`,
        });
        res.status(403).json({
          error: 'Forbidden: Cross-tenant access denied',
        });
        return;
      }
    }

    next();
  };
}
