import crypto from 'node:crypto';

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function hashEmailForSecurityLog(normalizedEmail: string): string {
  return crypto.createHash('sha256').update(normalizedEmail).digest('hex');
}

export function maskEmailForSecurityLog(normalizedEmail: string): string {
  const atIdx = normalizedEmail.indexOf('@');
  if (atIdx <= 0) {
    return '***';
  }
  const local = normalizedEmail.slice(0, atIdx);
  const domain = normalizedEmail.slice(atIdx + 1);
  const visiblePrefix = local.slice(0, 1);
  return `${visiblePrefix}***@${domain || '***'}`;
}
