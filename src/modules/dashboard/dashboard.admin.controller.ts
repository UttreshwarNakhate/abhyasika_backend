import type { Response } from 'express';
import { sendData } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import { getAdminDashboard } from './dashboard.service.js';

export const dashboardAdminController = {
  get: async (_req: ValidatedRequest<object>, res: Response) => {
    sendData(res, await getAdminDashboard());
  },
};
