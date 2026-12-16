import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createApiRouter } from './routes/api.ts';
import type { DataRepository } from './types.ts';

export interface BackendAppOptions {
  repo: DataRepository;
  sessionTtlMs?: number;
  nowFn?: () => number;
}

export function createBackendApp(options: BackendAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({ status: 'ok', service: 'school-backend-poc' });
  });

  app.use('/api', createApiRouter(options));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled backend error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
