import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { registerDeviceBody, unregisterDeviceBody, updateMeBody } from './user.account.schema.js';
import { getAccount, registerDevice, unregisterDevice, updateMyAccount } from './user.service.js';

export const userAccountController = {
  get: async (req: ValidatedRequest<object>, res: Response) => {
    sendData(res, await getAccount(getRequestContext(req).actor.userId));
  },

  update: async (req: ValidatedRequest<{ body: typeof updateMeBody }>, res: Response) => {
    sendData(res, await updateMyAccount(getRequestContext(req).actor.userId, req.body));
  },

  registerDevice: async (req: ValidatedRequest<{ body: typeof registerDeviceBody }>, res: Response) => {
    await registerDevice(getRequestContext(req).actor.userId, req.body.token, req.body.platform);
    res.status(204).end();
  },

  unregisterDevice: async (req: ValidatedRequest<{ body: typeof unregisterDeviceBody }>, res: Response) => {
    await unregisterDevice(getRequestContext(req).actor.userId, req.body.token);
    res.status(204).end();
  },
};
