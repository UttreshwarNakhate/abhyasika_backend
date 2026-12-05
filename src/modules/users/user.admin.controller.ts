import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { listUsersQuery, userIdParams, userStatusBody } from './user.schema.js';
import { activateUser, deactivateUser, getUser, listUsers } from './user.service.js';

type StatusChange = ValidatedRequest<{ params: typeof userIdParams; body: typeof userStatusBody }>;

export const userAdminController = {
  list: async (req: ValidatedRequest<{ query: typeof listUsersQuery }>, res: Response) => {
    const { items, meta } = await listUsers(req.query);
    sendPage(res, items, meta);
  },

  get: async (req: ValidatedRequest<{ params: typeof userIdParams }>, res: Response) => {
    sendData(res, await getUser(req.params.userId));
  },

  deactivate: async (req: StatusChange, res: Response) => {
    sendData(res, await deactivateUser(getRequestContext(req), req.params.userId, req.body.reason));
  },

  activate: async (req: StatusChange, res: Response) => {
    sendData(res, await activateUser(getRequestContext(req), req.params.userId, req.body.reason));
  },
};
