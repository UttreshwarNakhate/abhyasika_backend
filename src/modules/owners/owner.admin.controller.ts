import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { listOwnersQuery, optionalReasonBody, ownerIdParams, requiredReasonBody } from './owner.schema.js';
import { changeOwnerStatus, getOwner, listOwners, type OwnerAction } from './owner.service.js';

type WithReason<B extends typeof optionalReasonBody | typeof requiredReasonBody> = ValidatedRequest<{
  params: typeof ownerIdParams;
  body: B;
}>;

function statusAction<B extends typeof optionalReasonBody | typeof requiredReasonBody>(action: OwnerAction) {
  return async (req: WithReason<B>, res: Response) => {
    sendData(res, await changeOwnerStatus(getRequestContext(req), req.params.ownerId, action, req.body.reason));
  };
}

export const ownerAdminController = {
  list: async (req: ValidatedRequest<{ query: typeof listOwnersQuery }>, res: Response) => {
    const { items, meta } = await listOwners(req.query);
    sendPage(res, items, meta);
  },

  get: async (req: ValidatedRequest<{ params: typeof ownerIdParams }>, res: Response) => {
    sendData(res, await getOwner(req.params.ownerId));
  },

  approve: statusAction<typeof optionalReasonBody>('approve'),
  reject: statusAction<typeof requiredReasonBody>('reject'),
  suspend: statusAction<typeof requiredReasonBody>('suspend'),
  reinstate: statusAction<typeof optionalReasonBody>('reinstate'),
};
