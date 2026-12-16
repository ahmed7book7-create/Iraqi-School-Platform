import type { PoolConfig } from 'pg';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function requireEnv(env: NodeJS.ProcessEnv, key: string): string {
  const val = env[key]?.trim();
  if (!val) {
    throw new Error(`Missing required database environment variable: ${key}`);
  }
  return val;
}

function parsePort(raw: string | undefined, defaultPort = 5432): number {
  const value = raw?.trim();
  if (!value) {
    return defaultPort;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PostgreSQL port: ${raw}`);
  }
  return parsed;
}

function assertProductionTlsNotDisabled(env: NodeJS.ProcessEnv, connectionString?: string): void {
  const sslMode = env.PGSSLMODE?.trim().toLowerCase();
  const rawSslFlag = env.PG_SSL?.trim().toLowerCase();
  const explicitDisable = env.DB_DISABLE_SSL?.trim().toLowerCase();

  if (
    sslMode === 'disable' ||
    sslMode === 'allow' ||
    sslMode === 'prefer' ||
    rawSslFlag === 'false' ||
    rawSslFlag === '0' ||
    explicitDisable === 'true'
  ) {
    throw new Error(
      'Production database configuration forbids disabling TLS or skipping server certificate verification',
    );
  }

  if (connectionString) {
    const lowered = connectionString.toLowerCase();
    if (
      lowered.includes('sslmode=disable') ||
      lowered.includes('sslmode=allow') ||
      lowered.includes('sslmode=prefer') ||
      lowered.includes('ssl=false')
    ) {
      throw new Error(
        'Production DATABASE_URL forbids sslmode=disable/allow/prefer or ssl=false',
      );
    }
  }
}

/**
 * إعداد الاتصال الإنتاجي:
 * - يتطلب متغيرات بيئة صريحة دون أي قيم افتراضية لكلمات المرور أو المضيف.
 * - يمنع ssl: false منعاً باتاً.
 * - يفرض TLS مع rejectUnauthorized: true للتحقق من شهادة خادم PostgreSQL.
 */
export function buildProductionDatabaseConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: { max?: number } = {},
): PoolConfig {
  const connectionString = env.DATABASE_URL?.trim();
  assertProductionTlsNotDisabled(env, connectionString);

  const caPem = env.PG_SSL_CA_PEM?.trim();
  const tlsConfig: { rejectUnauthorized: true; ca?: string } = {
    rejectUnauthorized: true,
    ...(caPem ? { ca: caPem } : {}),
  };

  if (connectionString) {
    return {
      connectionString,
      max: overrides.max ?? 16,
      connectionTimeoutMillis: 10_000,
      ssl: tlsConfig,
    };
  }

  const host = requireEnv(env, 'PGHOST');
  const port = parsePort(env.PGPORT, 5432);
  const database = requireEnv(env, 'PGDATABASE');
  const user = requireEnv(env, 'PG_APP_USER');
  const password = requireEnv(env, 'PG_APP_PASSWORD');

  return {
    host,
    port,
    database,
    user,
    password,
    max: overrides.max ?? 16,
    connectionTimeoutMillis: 10_000,
    ssl: tlsConfig,
  };
}

/**
 * إعداد الاختبار المحلي المنفصل:
 * - يُمنع تشغيله إذا كانت NODE_ENV=production.
 * - يتطلب تمرير اسم المستخدم وكلمة المرور عبر متغيرات البيئة (بدون أي كلمة مرور ثابتة في الشيفرة).
 * - لا يسمح بـ ssl: false إلا لمضيف محلي (loopback) فقط.
 */
export function buildLocalTestDatabaseConfig(
  env: NodeJS.ProcessEnv = process.env,
  overrides: { max?: number } = {},
): PoolConfig {
  if (env.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Local test database config cannot be used when NODE_ENV=production');
  }

  const host = requireEnv(env, 'TEST_PG_HOST');
  const port = parsePort(env.TEST_PG_PORT, 5432);
  const database = requireEnv(env, 'TEST_PG_DATABASE');
  const user = requireEnv(env, 'TEST_PG_APP_USER');
  const password = requireEnv(env, 'TEST_PG_APP_PASSWORD');

  if (!LOOPBACK_HOSTS.has(host) && !host.startsWith('/')) {
    throw new Error(
      `Local test configuration with ssl: false is restricted to loopback hosts or Unix sockets; got "${host}"`,
    );
  }

  return {
    host,
    port,
    database,
    user,
    password,
    max: overrides.max ?? 16,
    connectionTimeoutMillis: 10_000,
    ssl: false,
  };
}
