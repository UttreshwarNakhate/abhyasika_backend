import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { registerOwnerBody, updateOwnerProfileBody } from './owner.schema.js';
import { getOwnProfile, registerOwner, updateOwnProfile } from './owner.service.js';

export const ownerVendorController = {
  register: async (req: ValidatedRequest<{ body: typeof registerOwnerBody }>, res: Response) => {
    sendData(res, await registerOwner(getRequestContext(req), req.body), 201);
  },

  getProfile: async (req: ValidatedRequest<object>, res: Response) => {
    sendData(res, await getOwnProfile(getRequestContext(req).actor.userId));
  },

  updateProfile: async (req: ValidatedRequest<{ body: typeof updateOwnerProfileBody }>, res: Response) => {
    sendData(res, await updateOwnProfile(getRequestContext(req), req.body));
  },
};
