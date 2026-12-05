import { Router } from 'express';
import { AppError } from '../../shared/errors/app-error.js';
import { sendData } from '../../shared/http/response.js';
import './health.openapi.js';

export interface HealthDependencies {
  checkDatabase: () => Promise<void>;
}

/** Infrastructure endpoints, deliberately outside /api/v1 (used by Render health checks). */
export function createHealthRouter({ checkDatabase }: HealthDependencies): Router {
  const router = Router();

  router.get('/health/live', (_req, res) => {
    sendData(res, { status: 'ok' });
  });

  router.get('/health/ready', async (req, res) => {
    try {
      await checkDatabase();
    } catch (err) {
      req.log.warn({ err }, 'Readiness check failed: database unreachable');
      throw new AppError('SERVICE_UNAVAILABLE', { message: 'Database unreachable', cause: err });
    }
    sendData(res, { status: 'ok', checks: { database: 'ok' } });
  });

  return router;
}
