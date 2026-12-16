import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import { Pool } from 'pg';
import { createHardenedApp } from '../src/app.ts';
import {
  consumeLoginAttempt,
  finalizeLoginFailure,
  releaseLoginSuccess,
} from '../src/db/postgres.ts';
import {
  runConstantCostDummyPasswordCheck,
  verifyPassword,
} from '../src/security/password.ts';
import { provisionAndSeedHardenedTestDb, TEST_PASSWORDS } from './testDbHelper.ts';

let adminPool: Pool;
let runtimePool: Pool;

async function startTempServer(app: ReturnType<typeof createHardenedApp>): Promise<{
  server: Server;
  baseUrl: string;
}> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function stopTempServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

async function postLogin(
  baseUrl: string,
  email: string,
  password: string,
): Promise<{ status: number; headers: Headers; json: Record<string, any> }> {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const json = (await res.json()) as Record<string, any>;
  return { status: res.status, headers: res.headers, json };
}

before(async () => {
  const provisioned = await provisionAndSeedHardenedTestDb();
  adminPool = provisioned.adminPool;
  runtimePool = provisioned.runtimePool;
  await provisioned.singleConnPool.end();
});

after(async () => {
  await runtimePool.end();
  await adminPool.end();
});

test('1. Concurrency SQL & SECURITY DEFINER catalog: new atomic rate-limit functions are hardened and owned by pgadmin', async () => {
  const fnAudit = await adminPool.query<{
    proname: string;
    owner: string;
    prosecdef: boolean;
    proconfig: string[];
    public_exec: boolean;
    runtime_exec: boolean;
  }>(`
    SELECT p.proname,
           pg_get_userbyid(p.proowner) AS owner,
           p.prosecdef,
           p.proconfig,
           has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
           has_function_privilege('school_app_runtime', p.oid, 'EXECUTE') AS runtime_exec
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'app_consume_login_attempt',
        'app_complete_login_failure',
        'app_release_login_success',
        'app_clear_login_failures'
      )
    ORDER BY p.proname
  `);

  assert.equal(fnAudit.rows.length, 4);
  for (const fn of fnAudit.rows) {
    assert.equal(fn.owner, 'pgadmin');
    assert.equal(fn.prosecdef, true);
    assert.deepEqual(fn.proconfig, ['search_path=""']);
    assert.equal(fn.public_exec, false);
    assert.equal(fn.runtime_exec, true);
  }
});

test('2. 10 concurrent HTTP login requests at limit 5: exact 5 allowed to scrypt, exact 5 rejected pre-scrypt for both non-existent and existing emails', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_rate_limits');

  let verifyCalls = 0;
  let dummyCalls = 0;
  const nowMs = Date.UTC(2026, 11, 13, 14, 0, 0);

  const app = createHardenedApp({
    pool: runtimePool,
    nowFn: () => nowMs,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
      maxEmailFailures: 5,
      maxIpFailures: 100,
    },
    cryptoHooks: {
      verifyPasswordFn: (pwd, hash) => {
        verifyCalls += 1;
        return verifyPassword(pwd, hash);
      },
      dummyPasswordCheckFn: (pwd) => {
        dummyCalls += 1;
        runConstantCostDummyPasswordCheck(pwd);
      },
    },
  });

  const { server, baseUrl } = await startTempServer(app);
  try {
    // A) 10 concurrent attempts with non-existent email
    const missingEmail = 'burst-missing-10@outside.test';
    const missingResponses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        postLogin(baseUrl, missingEmail, `WrongMissing#${idx}`),
      ),
    );

    const missing401 = missingResponses.filter((r) => r.status === 401);
    const missing429 = missingResponses.filter((r) => r.status === 429);
    assert.equal(missing401.length, 5, 'Exactly 5 missing-email requests reach 401');
    assert.equal(missing429.length, 5, 'Exactly 5 excess missing-email requests return 429');
    assert.equal(dummyCalls, 5, 'Exactly 5 dummy scrypt checks executed; 5 blocked pre-scrypt');
    assert.equal(verifyCalls, 0);

    for (const r of missing429) {
      assert.equal(r.headers.get('retry-after'), '900');
    }

    const missingDb = await adminPool.query<{ failure_count: number; locked_until: Date | null }>(
      'SELECT failure_count, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${missingEmail}`],
    );
    assert.equal(missingDb.rows[0].failure_count, 5);
    assert.ok(missingDb.rows[0].locked_until !== null);

    // Reset counters for existing-account burst
    verifyCalls = 0;
    dummyCalls = 0;

    // B) 10 concurrent attempts with existing email + wrong password
    const existingEmail = 'alpha-teacher@int-poc.test';
    const existingResponses = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        postLogin(baseUrl, existingEmail, `WrongExisting#${idx}`),
      ),
    );

    const existing401 = existingResponses.filter((r) => r.status === 401);
    const existing429 = existingResponses.filter((r) => r.status === 429);
    assert.equal(existing401.length, 5, 'Exactly 5 existing-email requests reach 401');
    assert.equal(existing429.length, 5, 'Exactly 5 excess existing-email requests return 429');
    assert.equal(verifyCalls, 5, 'Exactly 5 real scrypt verifications executed; 5 blocked pre-scrypt');
    assert.equal(dummyCalls, 0);

    // Anti-enumeration parity across 401 and 429 bodies
    assert.deepEqual(existing401[0].json, missing401[0].json);
    assert.deepEqual(existing429[0].json, missing429[0].json);
    assert.equal(existing429[0].headers.get('retry-after'), '900');

    const existingDb = await adminPool.query<{ failure_count: number; locked_until: Date | null }>(
      'SELECT failure_count, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${existingEmail}`],
    );
    assert.equal(existingDb.rows[0].failure_count, 5);
    assert.ok(existingDb.rows[0].locked_until !== null);

    console.log(
      `[TEST_10_CONCURRENT] missing(401=${missing401.length},429=${missing429.length},scrypt=${5}) existing(401=${existing401.length},429=${existing429.length},scrypt=${verifyCalls})`,
    );
  } finally {
    await stopTempServer(server);
  }
});

test('3. Dozens of concurrent HTTP requests (30 parallel) at varied email and IP limits enforce strict bounds with zero scrypt waste', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_rate_limits');

  let totalScryptCalls = 0;
  const nowMs = Date.UTC(2026, 11, 13, 15, 0, 0);

  // 3A: 30 concurrent attempts on a single email with maxEmailFailures = 7
  const emailApp = createHardenedApp({
    pool: runtimePool,
    nowFn: () => nowMs,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 10 * 60 * 1000,
      maxEmailFailures: 7,
      maxIpFailures: 100,
    },
    cryptoHooks: {
      verifyPasswordFn: (pwd, hash) => {
        totalScryptCalls += 1;
        return verifyPassword(pwd, hash);
      },
      dummyPasswordCheckFn: (pwd) => {
        totalScryptCalls += 1;
        runConstantCostDummyPasswordCheck(pwd);
      },
    },
  });

  const s1 = await startTempServer(emailApp);
  try {
    const email30 = 'beta-teacher@int-poc.test';
    const res30 = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        postLogin(s1.baseUrl, email30, `HeavyBurst#${i}`),
      ),
    );
    const allowedCount = res30.filter((r) => r.status === 401).length;
    const rejectedCount = res30.filter((r) => r.status === 429).length;
    assert.equal(allowedCount, 7);
    assert.equal(rejectedCount, 23);
    assert.equal(totalScryptCalls, 7, '23 excess requests blocked before scrypt');

    const row = await adminPool.query<{ failure_count: number }>(
      'SELECT failure_count FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${email30}`],
    );
    assert.equal(row.rows[0].failure_count, 7);
  } finally {
    await stopTempServer(s1.server);
  }

  // 3B: 30 concurrent IP-spray attempts across 30 different emails with maxIpFailures = 8
  await adminPool.query('TRUNCATE TABLE public.app_login_rate_limits');
  totalScryptCalls = 0;

  const ipApp = createHardenedApp({
    pool: runtimePool,
    nowFn: () => nowMs,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 5 * 60 * 1000,
      maxEmailFailures: 5,
      maxIpFailures: 8,
    },
    cryptoHooks: {
      verifyPasswordFn: (pwd, hash) => {
        totalScryptCalls += 1;
        return verifyPassword(pwd, hash);
      },
      dummyPasswordCheckFn: (pwd) => {
        totalScryptCalls += 1;
        runConstantCostDummyPasswordCheck(pwd);
      },
    },
  });

  const s2 = await startTempServer(ipApp);
  try {
    const spray30 = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        postLogin(s2.baseUrl, `spray-target-${i}@outside.test`, 'SprayPass!'),
      ),
    );
    const allowedIp = spray30.filter((r) => r.status === 401).length;
    const rejectedIp = spray30.filter((r) => r.status === 429).length;
    assert.equal(allowedIp, 8);
    assert.equal(rejectedIp, 22);
    assert.equal(totalScryptCalls, 8, 'IP burst blocked 22 requests prior to scrypt');

    for (const r of spray30.filter((x) => x.status === 429)) {
      assert.equal(r.headers.get('retry-after'), '300');
    }

    const ipRows = await adminPool.query<{ failure_count: number }>(
      "SELECT failure_count FROM public.app_login_rate_limits WHERE rate_key LIKE 'ip:%'",
    );
    assert.equal(ipRows.rows.length, 1);
    assert.equal(ipRows.rows[0].failure_count, 8);

    console.log(
      `[TEST_30_CONCURRENT] email_limit=7(allowed=7,blocked=23,scrypt=7) ip_limit=8(allowed=8,blocked=22,scrypt=8)`,
    );
  } finally {
    await stopTempServer(s2.server);
  }
});

test('4. Shared IP protection: legitimate user success preserves attacker prior IP failure history and does not self-DoS valid users', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_rate_limits');
  const nowMs = Date.UTC(2026, 11, 13, 16, 0, 0);

  const app = createHardenedApp({
    pool: runtimePool,
    nowFn: () => nowMs,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
      maxEmailFailures: 5,
      maxIpFailures: 6,
    },
  });

  const { server, baseUrl } = await startTempServer(app);
  try {
    // Attacker makes 4 failed attempts on victim accounts from the shared IP
    for (let i = 1; i <= 4; i++) {
      const r = await postLogin(baseUrl, `victim-${i}@outside.test`, 'BadPass!');
      assert.equal(r.status, 401);
    }

    // Legitimate user logs in successfully 3 times from the SAME shared IP:
    // Every login succeeds (200) AND releases only its own slot, leaving attacker's 4 failures intact!
    for (let j = 1; j <= 3; j++) {
      const ok = await postLogin(baseUrl, 'alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
      assert.equal(ok.status, 200);
    }

    const ipState = await adminPool.query<{ failure_count: number; locked_until: Date | null }>(
      "SELECT failure_count, locked_until FROM public.app_login_rate_limits WHERE rate_key LIKE 'ip:%'",
    );
    assert.equal(ipState.rows[0].failure_count, 4, 'Prior attacker failures on shared IP must NOT be wiped');
    assert.equal(ipState.rows[0].locked_until, null);

    // Now attacker only needs 2 more failures (5, 6) to exhaust IP limit of 6!
    assert.equal((await postLogin(baseUrl, 'victim-5@outside.test', 'BadPass!')).status, 401);
    assert.equal((await postLogin(baseUrl, 'victim-6@outside.test', 'BadPass!')).status, 401);

    // Attempt #7 from this IP is immediately blocked (429)
    const blocked = await postLogin(baseUrl, 'victim-7@outside.test', 'BadPass!');
    assert.equal(blocked.status, 429);
  } finally {
    await stopTempServer(server);
  }
});

test('5. Deadlock freedom: crossing concurrent (email, ip) consume, release & finalize calls finish with 0 PostgreSQL deadlocks', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits');
  const nowMs = Date.UTC(2026, 11, 13, 17, 0, 0);

  const emails = ['e1@x.test', 'e2@x.test', 'e3@x.test', 'e4@x.test'];
  const ips = ['ip:10.0.0.1', 'ip:10.0.0.2', 'ip:10.0.0.3', 'ip:10.0.0.4'];

  // Phase A: Concurrent consume across crossing (email, ip) pairs + mixed release calls
  const preConsumed = await Promise.all(
    Array.from({ length: 16 }, (_, k) =>
      consumeLoginAttempt(runtimePool, {
        emailKey: `email:${emails[k % emails.length]}`,
        ipKey: ips[(k + 1) % ips.length],
        nowMs,
        windowMs: 15 * 60 * 1000,
        maxEmailAttempts: 100,
        maxIpAttempts: 100,
        lockoutMs: 15 * 60 * 1000,
      }),
    ),
  );

  const tasks: Array<Promise<unknown>> = [];
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < emails.length; i++) {
      for (let j = 0; j < ips.length; j++) {
        const emailKey = `email:${emails[(i + round) % emails.length]}`;
        const ipKey = ips[(ips.length - 1 - j + round) % ips.length];
        tasks.push(
          consumeLoginAttempt(runtimePool, {
            emailKey,
            ipKey,
            nowMs,
            windowMs: 15 * 60 * 1000,
            maxEmailAttempts: 100,
            maxIpAttempts: 100,
            lockoutMs: 15 * 60 * 1000,
          }),
        );
      }
    }
  }
  for (const res of preConsumed) {
    assert.ok(res.reservationId);
    tasks.push(releaseLoginSuccess(runtimePool, res.reservationId!, nowMs));
  }
  await Promise.all(tasks);

  // Phase B: Fresh crossing matrix (4 emails x 4 IPs x 2 = 32 calls) -> verify zero lost active reservations & zero lost failures
  await adminPool.query('TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits');
  const strictTasks: Array<Promise<{ allowed: boolean; reservationId: string | null }>> = [];
  for (let rep = 0; rep < 2; rep++) {
    for (const email of emails) {
      for (const ipKey of ips) {
        strictTasks.push(
          consumeLoginAttempt(runtimePool, {
            emailKey: `email:${email}`,
            ipKey,
            nowMs,
            windowMs: 15 * 60 * 1000,
            maxEmailAttempts: 100,
            maxIpAttempts: 100,
            lockoutMs: 15 * 60 * 1000,
          }),
        );
      }
    }
  }
  const strictResults = await Promise.all(strictTasks);
  assert.equal(strictResults.filter((r) => r.allowed && r.reservationId).length, 32);

  const counts = await adminPool.query<{
    rate_key: string;
    failure_count: number;
    active_reservations: number;
  }>(
    'SELECT rate_key, failure_count, active_reservations FROM public.app_login_rate_limits ORDER BY rate_key',
  );
  assert.equal(counts.rows.length, 8);
  for (const row of counts.rows) {
    assert.equal(row.active_reservations, 8, `Expected zero lost active reservations for ${row.rate_key}`);
    assert.equal(row.failure_count, 0);
  }

  // Finalize all 32 reservations concurrently using their unique reservationIds -> zero deadlocks
  await Promise.all(
    strictResults.map((r) =>
      finalizeLoginFailure(runtimePool, {
        reservationId: r.reservationId!,
        nowMs,
        windowMs: 15 * 60 * 1000,
        maxEmailAttempts: 100,
        maxIpAttempts: 100,
        lockoutMs: 15 * 60 * 1000,
      }),
    ),
  );

  const finalizedCounts = await adminPool.query<{
    rate_key: string;
    failure_count: number;
    active_reservations: number;
  }>(
    'SELECT rate_key, failure_count, active_reservations FROM public.app_login_rate_limits ORDER BY rate_key',
  );
  assert.equal(finalizedCounts.rows.length, 8);
  for (const row of finalizedCounts.rows) {
    assert.equal(row.failure_count, 8, `Expected zero lost failure counts for ${row.rate_key}`);
    assert.equal(row.active_reservations, 0);
  }
});

test('6. Fail-closed (503) when database / rate-limiter fails: valid credentials rejected and 0 scrypt checks run', async () => {
  let scryptCalls = 0;
  const failingPool = new Pool({
    host: '127.0.0.1',
    port: 1, // unreachable port -> immediate connection refusal
    user: 'school_app_runtime',
    password: 'invalid',
    database: 'school_platform_hardened',
    connectionTimeoutMillis: 300,
  });

  const app = createHardenedApp({
    pool: failingPool,
    cryptoHooks: {
      verifyPasswordFn: (pwd, hash) => {
        scryptCalls += 1;
        return verifyPassword(pwd, hash);
      },
      dummyPasswordCheckFn: (pwd) => {
        scryptCalls += 1;
        runConstantCostDummyPasswordCheck(pwd);
      },
    },
  });

  const { server, baseUrl } = await startTempServer(app);
  try {
    const res = await postLogin(baseUrl, 'alpha-admin@int-poc.test', TEST_PASSWORDS.alphaAdmin);
    assert.equal(res.status, 503);
    assert.equal(res.json.error, 'Authentication service temporarily unavailable');
    assert.equal(scryptCalls, 0);
  } finally {
    await stopTempServer(server);
    await failingPool.end();
  }
});

test('7. Lockout expiration & Retry-After precision: blocks during lockout with shrinking Retry-After and restores access after expiry', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_rate_limits');
  let clock = Date.UTC(2026, 11, 13, 18, 0, 0);
  const lockoutMs = 15 * 60 * 1000;

  const app = createHardenedApp({
    pool: runtimePool,
    nowFn: () => clock,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs,
      maxEmailFailures: 5,
      maxIpFailures: 50,
    },
  });

  const { server, baseUrl } = await startTempServer(app);
  try {
    for (let i = 0; i < 5; i++) {
      const fail = await postLogin(baseUrl, 'alpha-teacher@int-poc.test', `Bad#${i}`);
      assert.equal(fail.status, 401);
    }

    // Immediate blocked request -> Retry-After = 900s
    const blockedStart = await postLogin(
      baseUrl,
      'alpha-teacher@int-poc.test',
      TEST_PASSWORDS.alphaTeacher,
    );
    assert.equal(blockedStart.status, 429);
    assert.equal(blockedStart.headers.get('retry-after'), '900');

    // Advance 5 minutes -> Retry-After = 600s
    clock += 5 * 60 * 1000;
    const blockedMid = await postLogin(
      baseUrl,
      'alpha-teacher@int-poc.test',
      TEST_PASSWORDS.alphaTeacher,
    );
    assert.equal(blockedMid.status, 429);
    assert.equal(blockedMid.headers.get('retry-after'), '600');

    // Advance remaining 10 minutes + 1s -> lockout expired -> valid login succeeds!
    clock += 10 * 60 * 1000 + 1000;
    const recovered = await postLogin(
      baseUrl,
      'alpha-teacher@int-poc.test',
      TEST_PASSWORDS.alphaTeacher,
    );
    assert.equal(recovered.status, 200);
    assert.ok(typeof recovered.json.token === 'string');

    // Also verify missing email recovers fresh window count = 1 after lockout expiry
    for (let i = 0; i < 5; i++) {
      assert.equal((await postLogin(baseUrl, 'temp-lock@outside.test', `Wrong#${i}`)).status, 401);
    }
    assert.equal((await postLogin(baseUrl, 'temp-lock@outside.test', 'Wrong#5')).status, 429);

    clock += lockoutMs + 1000;
    assert.equal((await postLogin(baseUrl, 'temp-lock@outside.test', 'Wrong#after')).status, 401);
    const freshRow = await adminPool.query<{ failure_count: number; locked_until: Date | null }>(
      'SELECT failure_count, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
      ['email:temp-lock@outside.test'],
    );
    assert.equal(freshRow.rows[0].failure_count, 1);
    assert.equal(freshRow.rows[0].locked_until, null);
  } finally {
    await stopTempServer(server);
  }
});
