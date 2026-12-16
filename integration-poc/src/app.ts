import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Pool } from 'pg';
import { createIntegrationRouter } from './routes/api.ts';

export interface IntegrationAppOptions {
  pool: Pool;
  sessionTtlMs?: number;
  nowFn?: () => number;
}

export function createIntegrationApp(options: IntegrationAppOptions): Express {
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

  app.use('/api', createIntegrationRouter(options));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled integration backend error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
