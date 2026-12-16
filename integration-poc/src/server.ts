import { createIntegrationApp } from './app.ts';
import { createRuntimePool } from './db/postgres.ts';

const port = Number(process.env.INTEGRATION_POC_PORT ?? 4010);
const runtimePool = createRuntimePool();
const app = createIntegrationApp({ pool: runtimePool });

const server = app.listen(port, '127.0.0.1', () => {
  console.log(`Express + PostgreSQL integration PoC listening on http://127.0.0.1:${port}`);
});

const shutdown = async () => {
  server.close(async () => {
    await runtimePool.end();
    process.exit(0);
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
