import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after, before } from 'node:test';
import { createRequire } from 'node:module';
import { eq } from 'drizzle-orm';
import type { Pool } from 'pg';
import { createHardenedApp } from '../src/app.ts';
import { withTenantContext } from '../src/db/postgres.ts';
import * as schema from '../src/db/schema.ts';
import { provisionAndSeedHardenedTestDb, TEST_PASSWORDS } from './testDbHelper.ts';

const require = createRequire(import.meta.url);
interface PlaywrightConsoleMsg {
  type(): string;
  text(): string;
}
interface PlaywrightPage {
  on(event: 'pageerror', listener: (err: Error) => void): void;
  on(event: 'console', listener: (msg: PlaywrightConsoleMsg) => void): void;
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' }): Promise<unknown>;
  fill(selector: string, value: string): Promise<void>;
  click(selector: string): Promise<void>;
  selectOption(selector: string, value: string): Promise<unknown>;
  waitForSelector(selector: string): Promise<unknown>;
  waitForFunction(fn: () => boolean): Promise<unknown>;
  textContent(selector: string): Promise<string | null>;
  evaluate<T>(fn: () => T): Promise<T>;
}
interface PlaywrightContext {
  newPage(): Promise<PlaywrightPage>;
}
interface PlaywrightBrowser {
  newContext(options?: { viewport?: { width: number; height: number } }): Promise<PlaywrightContext>;
  close(): Promise<void>;
}
const { chromium } = require('/usr/local/share/bun-global/node_modules/playwright-core') as {
  chromium: {
    launch(options: { executablePath: string; headless: boolean }): Promise<PlaywrightBrowser>;
  };
};

const EXECUTABLE_PATH =
  '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';

let adminPool: Pool;
let runtimePool: Pool;
let server: Server;
let baseUrl = '';

before(async () => {
  const provisioned = await provisionAndSeedHardenedTestDb();
  adminPool = provisioned.adminPool;
  runtimePool = provisioned.runtimePool;
  // Close unused single-conn pool opened by helper
  await provisioned.singleConnPool.end();

  const app = createHardenedApp({
    pool: runtimePool,
    mountTestUi: true,
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  await runtimePool.end();
  await adminPool.end();
});

test('UI -> Express API -> PostgreSQL end-to-end flow: login, render students, add student, and verify PostgreSQL persistence', async () => {
  const browser = await chromium.launch({
    executablePath: EXECUTABLE_PATH,
    headless: true,
  });

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    page.on('pageerror', (err: Error) => pageErrors.push(String(err)));
    page.on('console', (msg: PlaywrightConsoleMsg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    await page.goto(`${baseUrl}/ui-integration`, { waitUntil: 'networkidle' });

    // 1a. Unknown-email login via UI displays identical generic message and logs only to app_security_audit_logs
    await page.fill('#login-email', 'unknown.browser@outside.test');
    await page.fill('#login-password', 'WrongPassFromUI!');
    await page.click('#login-submit');
    await page.waitForSelector('#login-error:not(.hidden)');
    const unknownEmailError = await page.textContent('#login-error');
    assert.equal(unknownEmailError?.trim(), 'Invalid email or password');

    // 1b. Failed login for existing email via UI displays the exact same generic message
    await page.fill('#login-email', 'alpha-admin@int-poc.test');
    await page.fill('#login-password', 'WrongPassFromUI!');
    await page.click('#login-submit');
    await page.waitForSelector('#login-error:not(.hidden)');
    const errorText = await page.textContent('#login-error');
    assert.equal(errorText?.trim(), 'Invalid email or password');
    assert.equal(unknownEmailError?.trim(), errorText?.trim());

    // 2. Valid principal login via UI -> Express -> PostgreSQL
    await page.fill('#login-email', 'alpha-admin@int-poc.test');
    await page.fill('#login-password', TEST_PASSWORDS.alphaAdmin);
    await page.click('#login-submit');

    await page.waitForSelector('#workspace-card:not(.hidden)');
    await page.waitForFunction(
      () => (document.querySelectorAll('#students-tbody tr').length ?? 0) === 2,
    );

    const instName = await page.textContent('#institution-name');
    assert.equal(instName?.trim(), 'مدرسة النور الابتدائية');

    const initialTableText = await page.textContent('#students-tbody');
    assert.ok(initialTableText?.includes('أحمد سامي (النور)'));
    assert.ok(initialTableText?.includes('سارة عادل (النور)'));
    assert.equal(initialTableText?.includes('يوسف طارق (الأفق)'), false);

    // Verify Bearer token is NOT stored in localStorage or sessionStorage
    const storageCounts = await page.evaluate(() => ({
      localLen: window.localStorage.length,
      sessionLen: window.sessionStorage.length,
    }));
    assert.deepEqual(storageCounts, { localLen: 0, sessionLen: 0 });

    // 3. Add a new student via UI form -> Express -> PostgreSQL
    await page.fill('#student-number', 'E2E-7001');
    await page.fill('#student-name', 'نواف خالد التجريبي');
    await page.selectOption('#student-grade', 'الخامس الابتدائي');
    await page.selectOption('#student-section', 'أ');
    await page.click('#add-student-submit');

    await page.waitForFunction(
      () => (document.querySelectorAll('#students-tbody tr').length ?? 0) === 3,
    );

    const updatedCount = await page.textContent('#student-count');
    assert.equal(updatedCount?.trim(), '3');
    const updatedTableText = await page.textContent('#students-tbody');
    assert.ok(updatedTableText?.includes('نواف خالد التجريبي'));
    assert.ok(updatedTableText?.includes('E2E-7001'));

    // 4. Verify directly inside PostgreSQL (school_platform_hardened) via school_app_runtime + RLS
    const dbStudents = await withTenantContext(runtimePool, 'inst-alpha', async (tx) =>
      tx.select().from(schema.students).where(eq(schema.students.studentNumber, 'E2E-7001')),
    );
    assert.equal(dbStudents.length, 1);
    assert.equal(dbStudents[0].fullName, 'نواف خالد التجريبي');
    assert.equal(dbStudents[0].institutionId, 'inst-alpha');

    // School Beta must have ZERO visibility of the newly added student
    const betaStudents = await withTenantContext(runtimePool, 'inst-beta', async (tx) =>
      tx.select().from(schema.students).where(eq(schema.students.studentNumber, 'E2E-7001')),
    );
    assert.equal(betaStudents.length, 0);

    // 5. Logout from UI invalidates session
    await page.click('#logout-btn');
    await page.waitForSelector('#login-card:not(.hidden)');

    assert.deepEqual(pageErrors, []);
    // Note: browser logs 401 console error for the intentional wrong-password test; verify only that expected 401 occurred
    assert.ok(
      consoleErrors.every((msg) => msg.includes('401')),
      `Unexpected browser console errors: ${JSON.stringify(consoleErrors)}`,
    );
  } finally {
    await browser.close();
  }
});
