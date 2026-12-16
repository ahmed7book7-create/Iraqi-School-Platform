import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import type { Pool } from 'pg';
import { createHardenedApp } from '../src/app.ts';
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

test('Race 1 (Deterministic HTTP barrier): valid login completing BEFORE in-flight failed logins does NOT wipe active reservations or resulting failure_count / lockout', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_rate_limits');

  const targetEmail = 'alpha-admin@int-poc.test';
  const nowMs = Date.UTC(2026, 11, 13, 19, 0, 0);
  let scryptExecutions = 0;

  // Barrier holding the 4 wrong-password attempts inside scrypt until valid login completes releaseLoginSuccess
  let wrongArrived = 0;
  let resolveAllWrongArrived!: () => void;
  const allWrongInsideScrypt = new Promise<void>((resolve) => {
    resolveAllWrongArrived = resolve;
  });

  let releaseWrongAttempts!: () => void;
  const allowWrongToFinish = new Promise<void>((resolve) => {
    releaseWrongAttempts = resolve;
  });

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
      verifyPasswordFn: async (password, storedHash) => {
        scryptExecutions += 1;
        const matched = verifyPassword(password, storedHash);
        if (!matched) {
          wrongArrived += 1;
          if (wrongArrived === 4) {
            resolveAllWrongArrived();
          }
          // Pause wrong-password attempts AFTER consumeLoginAttempt and DURING scrypt
          await allowWrongToFinish;
        }
        return matched;
      },
      dummyPasswordCheckFn: (password) => {
        scryptExecutions += 1;
        runConstantCostDummyPasswordCheck(password);
      },
    },
  });

  const { server, baseUrl } = await startTempServer(app);
  try {
    // 1. Start 4 concurrent wrong-password HTTP requests; they reserve 4 slots and pause in scrypt
    const wrongPromises = Array.from({ length: 4 }, (_, i) =>
      postLogin(baseUrl, targetEmail, `WrongInFlight#${i}`),
    );
    await allWrongInsideScrypt;

    // 2. Start 1 valid-password HTTP request for the SAME email while the 4 wrong attempts are still in-flight
    //    and let it execute releaseLoginSuccess BEFORE the 4 wrong attempts finish!
    const validRes = await postLogin(baseUrl, targetEmail, TEST_PASSWORDS.alphaAdmin);
    assert.equal(validRes.status, 200, 'Valid login must succeed with HTTP 200');

    // 3. Inspect DB immediately AFTER releaseLoginSuccess and BEFORE the 4 wrong attempts finish:
    //    The 4 active reservations MUST still be tracked (active_reservations = 4, NOT wiped!)
    const midDb = await adminPool.query<{
      failure_count: number;
      active_reservations: number;
      locked_until: Date | null;
    }>(
      'SELECT failure_count, active_reservations, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${targetEmail}`],
    );
    assert.equal(midDb.rows.length, 1, 'Rate limit row must NOT be deleted while other requests are active');
    assert.equal(midDb.rows[0].failure_count, 0);
    assert.equal(midDb.rows[0].active_reservations, 4);
    assert.equal(midDb.rows[0].locked_until, null);

    // 4. Release the 4 in-flight wrong-password attempts so they finish after releaseLoginSuccess
    releaseWrongAttempts();
    const wrongResponses = await Promise.all(wrongPromises);
    for (const r of wrongResponses) {
      assert.equal(r.status, 401);
    }

    // 5. Inspect DB after all 4 wrong attempts complete:
    //    All 4 failed attempts MUST be counted accurately!
    const afterWrongDb = await adminPool.query<{
      failure_count: number;
      active_reservations: number;
      locked_until: Date | null;
    }>(
      'SELECT failure_count, active_reservations, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${targetEmail}`],
    );
    assert.equal(afterWrongDb.rows[0].failure_count, 4, 'All 4 completed failures must remain counted');
    assert.equal(afterWrongDb.rows[0].active_reservations, 0);
    assert.equal(afterWrongDb.rows[0].locked_until, null);

    // 6. Verify policy threshold & lockout enforcement:
    //    1 more failure (total 5) locks the account; the 6th failure (even valid password!) returns 429 pre-scrypt!
    const fifthFailure = await postLogin(baseUrl, targetEmail, 'Wrong#5');
    assert.equal(fifthFailure.status, 401);

    const lockedDb = await adminPool.query<{
      failure_count: number;
      active_reservations: number;
      locked_until: Date | null;
    }>(
      'SELECT failure_count, active_reservations, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${targetEmail}`],
    );
    assert.equal(lockedDb.rows[0].failure_count, 5);
    assert.equal(lockedDb.rows[0].active_reservations, 0);
    assert.ok(lockedDb.rows[0].locked_until !== null);

    const scryptBeforeBlocked = scryptExecutions;
    const blockedAfterLock = await postLogin(baseUrl, targetEmail, TEST_PASSWORDS.alphaAdmin);
    assert.equal(blockedAfterLock.status, 429);
    assert.equal(blockedAfterLock.headers.get('retry-after'), '900');
    assert.equal(scryptExecutions, scryptBeforeBlocked, 'Blocked request must execute 0 scrypt calls');

    console.log(
      `[RACE_1_SUCCESS_BEFORE_INFLIGHT_FAILURES] mid(fail=${midDb.rows[0].failure_count},active=${midDb.rows[0].active_reservations}) after4Wrong(fail=${afterWrongDb.rows[0].failure_count},active=${afterWrongDb.rows[0].active_reservations}) after5th(fail=${lockedDb.rows[0].failure_count},locked=true) postLockStatus=${blockedAfterLock.status} scryptOnBlocked=0`,
    );
  } finally {
    releaseWrongAttempts();
    await stopTempServer(server);
  }
});

test('Race 2 (Completed prior failures + valid login + concurrent valid/wrong bursts): valid login never resets prior or concurrent failures of the same email or IP', async () => {
  await adminPool.query('TRUNCATE TABLE public.app_login_rate_limits');

  const targetEmail = 'beta-admin@int-poc.test';
  const nowMs = Date.UTC(2026, 11, 13, 20, 0, 0);
  let scryptExecutions = 0;

  const app = createHardenedApp({
    pool: runtimePool,
    nowFn: () => nowMs,
    rateLimit: {
      windowMs: 15 * 60 * 1000,
      lockoutMs: 15 * 60 * 1000,
      maxEmailFailures: 5,
      maxIpFailures: 8,
    },
    cryptoHooks: {
      verifyPasswordFn: (pwd, hash) => {
        scryptExecutions += 1;
        return verifyPassword(pwd, hash);
      },
      dummyPasswordCheckFn: (pwd) => {
        scryptExecutions += 1;
        runConstantCostDummyPasswordCheck(pwd);
      },
    },
  });

  const { server, baseUrl } = await startTempServer(app);
  try {
    // 1. Complete 3 failed attempts first
    for (let i = 1; i <= 3; i++) {
      assert.equal((await postLogin(baseUrl, targetEmail, `PriorWrong#${i}`)).status, 401);
    }

    // 2. Legitimate login succeeds (200) -> releases ONLY its own reservation, preserving the 3 failures
    const validLogin = await postLogin(baseUrl, targetEmail, TEST_PASSWORDS.betaAdmin);
    assert.equal(validLogin.status, 200);

    const emailRowAfterSuccess = await adminPool.query<{
      failure_count: number;
      active_reservations: number;
    }>(
      'SELECT failure_count, active_reservations FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${targetEmail}`],
    );
    assert.equal(emailRowAfterSuccess.rows[0].failure_count, 3, 'Valid login must NOT wipe prior failures on same email');
    assert.equal(emailRowAfterSuccess.rows[0].active_reservations, 0);

    // 3. Fire 5 concurrent wrong-password attempts immediately after:
    //    Only 2 remaining slots (3 -> 4, 5) may enter scrypt; the other 3 MUST get 429 pre-scrypt!
    scryptExecutions = 0;
    const burst = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        postLogin(baseUrl, targetEmail, `PostSuccessBurst#${idx}`),
      ),
    );
    const c401 = burst.filter((r) => r.status === 401).length;
    const c429 = burst.filter((r) => r.status === 429).length;
    assert.equal(c401, 2, 'Only 2 slots remain before limit=5');
    assert.equal(c429, 3, 'Remaining 3 concurrent attempts must be rejected pre-scrypt');
    assert.equal(scryptExecutions, 2);

    const finalEmailRow = await adminPool.query<{
      failure_count: number;
      active_reservations: number;
      locked_until: Date | null;
    }>(
      'SELECT failure_count, active_reservations, locked_until FROM public.app_login_rate_limits WHERE rate_key = $1',
      [`email:${targetEmail}`],
    );
    assert.equal(finalEmailRow.rows[0].failure_count, 5);
    assert.equal(finalEmailRow.rows[0].active_reservations, 0);
    assert.ok(finalEmailRow.rows[0].locked_until !== null);

    console.log(
      `[RACE_2_PRIOR_FAILURES_PRESERVED] afterValid(fail=${emailRowAfterSuccess.rows[0].failure_count}) postBurst(401=${c401},429=${c429},scrypt=${scryptExecutions}) final(fail=${finalEmailRow.rows[0].failure_count},locked=true)`,
    );
  } finally {
    await stopTempServer(server);
  }
});
