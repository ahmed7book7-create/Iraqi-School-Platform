import { createHardenedApp } from './app.ts';
import {
  createLocalTestRuntimePool,
  createProductionRuntimePool,
} from './db/postgres.ts';

const port = Number(process.env.HARDENING_POC_PORT ?? 4020);
const isProd = process.env.NODE_ENV?.trim().toLowerCase() === 'production';

const runtimePool = isProd
  ? createProductionRuntimePool(process.env)
  : createLocalTestRuntimePool(process.env);

const app = createHardenedApp({
  pool: runtimePool,
  mountTestUi: !isProd && process.env.MOUNT_TEST_UI === 'true',
});

const server = app.listen(port, '127.0.0.1', () => {
  console.log(
    `Hardened School API (${isProd ? 'production' : 'local-test'}) listening on http://127.0.0.1:${port}`,
  );
});

const shutdown = async () => {
  server.close(async () => {
    await runtimePool.end();
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
