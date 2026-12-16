import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import {
  createHardenedRouter,
  type LoginCryptoHooks,
  type LoginRateLimitOptions,
} from './routes/api.ts';

export interface HardenedAppOptions {
  pool: Pool;
  sessionTtlMs?: number;
  nowFn?: () => number;
  rateLimit?: LoginRateLimitOptions;
  cryptoHooks?: LoginCryptoHooks;
  mountTestUi?: boolean;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const uiClientHtmlPath = path.resolve(currentDir, '../ui-client/index.html');

export function createHardenedApp(options: HardenedAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/health', async (_req, res) => {
    try {
      await options.pool.query('SELECT 1');
      res.status(200).json({ status: 'ok', database: 'postgresql-connected' });
    } catch {
      res.status(503).json({ status: 'degraded', database: 'unreachable' });
    }
  });

  if (options.mountTestUi) {
    app.get('/ui-integration', (_req, res) => {
      const html = fs.readFileSync(uiClientHtmlPath, 'utf8');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(200).send(html);
    });
  }

  app.use('/api', createHardenedRouter(options));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled hardened backend error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
