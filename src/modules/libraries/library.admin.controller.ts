import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { libraryIdParams, listLibrariesQuery, optionalReasonBody, requiredReasonBody } from './library.schema.js';
import { changeLibraryStatus, getLibrary, listLibraries, type LibraryAction } from './library.service.js';

type ReasonBody = typeof optionalReasonBody | typeof requiredReasonBody;

function statusAction<B extends ReasonBody>(action: LibraryAction) {
  return async (req: ValidatedRequest<{ params: typeof libraryIdParams; body: B }>, res: Response) => {
    sendData(res, await changeLibraryStatus(getRequestContext(req), req.params.libraryId, action, req.body.reason));
  };
}

export const libraryAdminController = {
  list: async (req: ValidatedRequest<{ query: typeof listLibrariesQuery }>, res: Response) => {
    const { items, meta } = await listLibraries(req.query);
    sendPage(res, items, meta);
  },

  get: async (req: ValidatedRequest<{ params: typeof libraryIdParams }>, res: Response) => {
    sendData(res, await getLibrary(req.params.libraryId));
  },

  approve: statusAction<typeof optionalReasonBody>('approve'),
  reject: statusAction<typeof requiredReasonBody>('reject'),
  suspend: statusAction<typeof requiredReasonBody>('suspend'),
  reinstate: statusAction<typeof optionalReasonBody>('reinstate'),
};
