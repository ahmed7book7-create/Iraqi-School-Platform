import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import type { Pool } from 'pg';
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

test('Idempotency 1: finalizing or releasing the exact same reservation_id twice performs ZERO changes on the second call', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits');
  const nowMs = Date.UTC(2026, 11, 13, 21, 0, 0);
  const emailKey = 'email:double-finalize@outside.test';
  const ipKey = 'ip:198.51.100.10';

  // A) Double failure completion on the same reservation_id
  const res1 = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  assert.equal(res1.allowed, true);
  assert.ok(res1.reservationId);

  const fail1 = await finalizeLoginFailure(runtimePool, {
    reservationId: res1.reservationId!,
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  assert.deepEqual(fail1, {
    applied: true,
    reservationStatus: 'failed',
    emailFailures: 1,
    ipFailures: 1,
  });

  // Second finalizeLoginFailure AND follow-up releaseLoginSuccess on SAME reservationId MUST be no-ops
  const fail2 = await finalizeLoginFailure(runtimePool, {
    reservationId: res1.reservationId!,
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  assert.deepEqual(fail2, {
    applied: false,
    reservationStatus: 'failed',
    emailFailures: 1,
    ipFailures: 1,
  });

  const releaseAfterFail = await releaseLoginSuccess(runtimePool, res1.reservationId!, nowMs);
  assert.deepEqual(releaseAfterFail, {
    released: false,
    reservationStatus: 'failed',
  });

  // B) Double releaseLoginSuccess while another reservation is active
  const res2 = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  const res3 = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  assert.ok(res2.reservationId && res3.reservationId && res2.reservationId !== res3.reservationId);

  // Release res2 twice, then attempt finalizeLoginFailure on res2
  const rel1 = await releaseLoginSuccess(runtimePool, res2.reservationId!, nowMs);
  assert.deepEqual(rel1, { released: true, reservationStatus: 'succeeded' });

  const rel2 = await releaseLoginSuccess(runtimePool, res2.reservationId!, nowMs);
  assert.deepEqual(rel2, { released: false, reservationStatus: 'succeeded' });

  const failAfterSuccess = await finalizeLoginFailure(runtimePool, {
    reservationId: res2.reservationId!,
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  assert.equal(failAfterSuccess.applied, false);
  assert.equal(failAfterSuccess.reservationStatus, 'succeeded');

  // res3 MUST remain active (active_reservations = 1, failure_count = 1)
  const dbRow = await adminPool.query<{ failure_count: number; active_reservations: number }>(
    'SELECT failure_count, active_reservations FROM public.app_login_rate_limits WHERE rate_key = $1',
    [emailKey],
  );
  assert.deepEqual(dbRow.rows[0], { failure_count: 1, active_reservations: 1 });

  const res3Row = await adminPool.query<{ status: string }>(
    'SELECT status FROM public.app_login_reservations WHERE reservation_id = $1',
    [res3.reservationId!],
  );
  assert.equal(res3Row.rows[0].status, 'active');
});

test('Idempotency 2 (Uncertain DB connection drop AFTER commit): retry / fallback cleanup does NOT undo failure or release another reservation', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits');
  const nowMs = Date.UTC(2026, 11, 13, 21, 10, 0);
  const email = 'alpha-teacher@int-poc.test';

  // Hold another concurrent reservation in-flight for the same email to prove it is never touched
  const otherReservation = await consumeLoginAttempt(runtimePool, {
    emailKey: `email:${email}`,
    ipKey: 'ip:127.0.0.1',
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  assert.equal(otherReservation.allowed, true);

  // Proxy pool that executes app_complete_login_failure on real PostgreSQL (commit succeeds!)
  // and THEN simulates a network socket drop before returning the response to Express!
  let droppedOnce = false;
  const proxyPool = new Proxy(runtimePool, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return async (...args: unknown[]) => {
          const sql = typeof args[0] === 'string' ? args[0] : '';
          const result = await (target.query as (...a: unknown[]) => Promise<unknown>)(...args);
          if (sql.includes('app_complete_login_failure') && !droppedOnce) {
            droppedOnce = true;
            const err = new Error('Simulated ECONNRESET after PostgreSQL commit');
            (err as NodeJS.ErrnoException).code = 'ECONNRESET';
            throw err;
          }
          return result;
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const app = createHardenedApp({
    pool: proxyPool,
    nowFn: () => nowMs,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
      maxEmailFailures: 5,
      maxIpFailures: 20,
    },
  });

  const { server, baseUrl } = await startTempServer(app);
  try {
    // Express runs consume -> scrypt (wrong password) -> app_complete_login_failure (COMMITS in PG, throws ECONNRESET!)
    // Express catch block sees !reservationFinalized and runs releaseLoginSuccess(reservationId) fallback!
    const res = await postLogin(baseUrl, email, 'WrongPassWithDrop!');
    assert.equal(res.status, 500);
    assert.equal(droppedOnce, true);

    // Verify in PostgreSQL:
    // 1) The committed failure WAS NOT undone or lost (failure_count === 1)!
    // 2) The fallback releaseLoginSuccess DID NOT touch otherReservation (active_reservations === 1)!
    const rateRow = await adminPool.query<{ failure_count: number; active_reservations: number }>(
      'SELECT failure_count, active_reservations FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${email}`],
    );
    assert.deepEqual(rateRow.rows[0], { failure_count: 1, active_reservations: 1 });

    const otherRow = await adminPool.query<{ status: string }>(
      'SELECT status FROM public.app_login_reservations WHERE reservation_id = $1',
      [otherReservation.reservationId!],
    );
    assert.equal(otherRow.rows[0].status, 'active');

    // Now test the symmetric drop on app_release_login_success too!
    let dropSuccessOnce = false;
    const successDropProxy = new Proxy(runtimePool, {
      get(target, prop, receiver) {
        if (prop === 'query') {
          return async (...args: unknown[]) => {
            const sql = typeof args[0] === 'string' ? args[0] : '';
            const result = await (target.query as (...a: unknown[]) => Promise<unknown>)(...args);
            if (sql.includes('app_release_login_success') && !dropSuccessOnce) {
              dropSuccessOnce = true;
              const err = new Error('Simulated ECONNRESET after release commit');
              (err as NodeJS.ErrnoException).code = 'ECONNRESET';
              throw err;
            }
            return result;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

    const app2 = createHardenedApp({
      pool: successDropProxy,
      nowFn: () => nowMs,
      rateLimit: { maxEmailFailures: 5, maxIpFailures: 20 },
    });
    const s2 = await startTempServer(app2);
    try {
      const r2 = await postLogin(s2.baseUrl, email, TEST_PASSWORDS.alphaTeacher);
      assert.equal(r2.status, 500);
      assert.equal(dropSuccessOnce, true);

      // Even after duplicate fallback releaseLoginSuccess, otherReservation MUST STILL be active (1) and failure_count STILL (1)!
      const rateRowAfter2 = await adminPool.query<{
        failure_count: number;
        active_reservations: number;
      }>(
        'SELECT failure_count, active_reservations FROM public.app_login_rate_limits WHERE rate_key = $1',
        [`email:${email}`],
      );
      assert.deepEqual(rateRowAfter2.rows[0], { failure_count: 1, active_reservations: 1 });
    } finally {
      await stopTempServer(s2.server);
    }
  } finally {
    await stopTempServer(server);
  }
});

test('Idempotency 3: 12 concurrent completion calls on the same reservation_id apply exactly ONCE with 0 deadlocks', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits');
  const nowMs = Date.UTC(2026, 11, 13, 21, 20, 0);
  const emailKey = 'email:same-res-storm@outside.test';
  const ipKey = 'ip:198.51.100.20';

  const res = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs,
    windowMs: 15 * 60 * 1000,
    maxEmailAttempts: 5,
    maxIpAttempts: 20,
    lockoutMs: 15 * 60 * 1000,
  });
  assert.ok(res.reservationId);

  // Fire 6 concurrent finalizeLoginFailure + 6 concurrent releaseLoginSuccess for the SAME reservationId
  const mixed = await Promise.all([
    ...Array.from({ length: 6 }, () =>
      finalizeLoginFailure(runtimePool, {
        reservationId: res.reservationId!,
        nowMs,
        windowMs: 15 * 60 * 1000,
        maxEmailAttempts: 5,
        maxIpAttempts: 20,
        lockoutMs: 15 * 60 * 1000,
      }).then((x) => ({ kind: 'fail', won: x.applied })),
    ),
    ...Array.from({ length: 6 }, () =>
      releaseLoginSuccess(runtimePool, res.reservationId!, nowMs).then((x) => ({
        kind: 'release',
        won: x.released,
      })),
    ),
  ]);

  const winners = mixed.filter((m) => m.won);
  assert.equal(winners.length, 1, 'Exactly ONE out of 12 concurrent completion calls may win');

  const row = await adminPool.query<{ failure_count: number; active_reservations: number }>(
    'SELECT failure_count, active_reservations FROM public.app_login_rate_limits WHERE rate_key = $1',
    [emailKey],
  );
  if (winners[0].kind === 'fail') {
    assert.deepEqual(row.rows[0], { failure_count: 1, active_reservations: 0 });
  } else {
    assert.equal(row.rows.length, 0);
  }
});

test('Idempotency 4 (HTTP concurrency + limits): concurrent valid login & multiple failed logins verify unique reservation IDs and strict email & IP limits', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits');
  const nowMs = Date.UTC(2026, 11, 13, 21, 30, 0);
  const email = 'alpha-admin@int-poc.test';
  let scryptCalls = 0;

  const app = createHardenedApp({
    pool: runtimePool,
    nowFn: () => nowMs,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
      maxEmailFailures: 4,
      maxIpFailures: 6,
    },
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
    // Send 1 valid + 7 wrong passwords concurrently on maxEmailFailures=4, maxIpFailures=6
    const responses = await Promise.all([
      postLogin(baseUrl, email, TEST_PASSWORDS.alphaAdmin),
      ...Array.from({ length: 7 }, (_, i) => postLogin(baseUrl, email, `MixedWrong#${i}`)),
    ]);

    const c200 = responses.filter((r) => r.status === 200).length;
    const c401 = responses.filter((r) => r.status === 401).length;
    const c429 = responses.filter((r) => r.status === 429).length;
    assert.equal(c200 + c401 + c429, 8);
    assert.ok(c401 <= 4, 'Completed failures cannot exceed maxEmailFailures=4');
    assert.ok(c429 >= 3, 'Excess concurrent requests rejected before scrypt');
    assert.equal(scryptCalls, c200 + c401);

    const reservations = await adminPool.query<{ status: string }>(
      'SELECT status FROM public.app_login_reservations WHERE email_key = $1',
      [`email:${email}`],
    );
    assert.equal(reservations.rows.length, c200 + c401);
    assert.equal(reservations.rows.filter((r) => r.status === 'succeeded').length, c200);
    assert.equal(reservations.rows.filter((r) => r.status === 'failed').length, c401);

    const emailRate = await adminPool.query<{
      failure_count: number;
      active_reservations: number;
    }>(
      'SELECT failure_count, active_reservations FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${email}`],
    );
    assert.equal(emailRate.rows[0].failure_count, c401);
    assert.equal(emailRate.rows[0].active_reservations, 0);
  } finally {
    await stopTempServer(server);
  }
});

test('Idempotency 5 (Window expiry with active reservations): in-flight reservations across window boundary remain tracked and never underflow or get lost', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_reservations, public.app_login_rate_limits');
  let clock = Date.UTC(2026, 11, 13, 22, 0, 0);
  const windowMs = 15 * 60 * 1000;
  const lockoutMs = 15 * 60 * 1000;
  const emailKey = 'email:window-overlap@outside.test';
  const ipKey = 'ip:198.51.100.55';

  // At t=0: record 1 completed failure + start 1 active reservation rOld
  const rOldFail = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs: clock,
    windowMs,
    maxEmailAttempts: 2,
    maxIpAttempts: 10,
    lockoutMs,
  });
  await finalizeLoginFailure(runtimePool, {
    reservationId: rOldFail.reservationId!,
    nowMs: clock,
    windowMs,
    maxEmailAttempts: 2,
    maxIpAttempts: 10,
    lockoutMs,
  });

  const rOldActive = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs: clock,
    windowMs,
    maxEmailAttempts: 2,
    maxIpAttempts: 10,
    lockoutMs,
  });
  assert.equal(rOldActive.allowed, true);

  // Advance clock PAST windowMs (t0 + 16 minutes) WHILE rOldActive is STILL 'active'
  clock += windowMs + 60 * 1000;

  // New attempt rNew at t0 + 16m: old failure (1) expired -> failure_count resets to 0,
  // BUT rOldActive MUST remain active (active_reservations: 1 -> 2), so maxEmailAttempts=2 now holds 2 active seats!
  const rNewActive = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs: clock,
    windowMs,
    maxEmailAttempts: 2,
    maxIpAttempts: 10,
    lockoutMs,
  });
  assert.equal(rNewActive.allowed, true);
  assert.equal(rNewActive.emailCount, 2);

  // A 3rd concurrent attempt rBlocked at t0 + 16m sees failure_count(0) + active_reservations(2) >= 2 -> REJECTED!
  const rBlocked = await consumeLoginAttempt(runtimePool, {
    emailKey,
    ipKey,
    nowMs: clock,
    windowMs,
    maxEmailAttempts: 2,
    maxIpAttempts: 10,
    lockoutMs,
  });
  assert.equal(rBlocked.allowed, false);

  const overlapState = await adminPool.query<{
    failure_count: number;
    active_reservations: number;
  }>(
    'SELECT failure_count, active_reservations FROM public.app_login_rate_limits WHERE rate_key = $1',
    [emailKey],
  );
  assert.deepEqual(overlapState.rows[0], { failure_count: 0, active_reservations: 2 });

  // Now rOldActive succeeds (releases ONLY rOldActive) and rNewActive fails ->
  // failure_count = 1, active_reservations = 0 (strictly consistent, zero lost seats, zero underflow!)
  await releaseLoginSuccess(runtimePool, rOldActive.reservationId!, clock);
  await finalizeLoginFailure(runtimePool, {
    reservationId: rNewActive.reservationId!,
    nowMs: clock,
    windowMs,
    maxEmailAttempts: 2,
    maxIpAttempts: 10,
    lockoutMs,
  });

  const finalState = await adminPool.query<{
    failure_count: number;
    active_reservations: number;
    locked_until: Date | null;
  }>(
    'SELECT failure_count, active_reservations, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
    [emailKey],
  );
  assert.deepEqual(finalState.rows[0], {
    failure_count: 1,
    active_reservations: 0,
    locked_until: null,
  });
});
