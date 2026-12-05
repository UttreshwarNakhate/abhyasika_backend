import type { Response } from 'express';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import { sendPage } from '../../shared/http/response.js';
import type { listAuditLogsQuery } from './audit.schema.js';
import { listAuditLogs } from './audit.service.js';

export const auditAdminController = {
  list: async (req: ValidatedRequest<{ query: typeof listAuditLogsQuery }>, res: Response) => {
    const { items, meta } = await listAuditLogs(req.query);
    sendPage(res, items, meta);
  },
};
