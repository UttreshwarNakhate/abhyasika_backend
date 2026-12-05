import type { Response } from 'express';
import { getRequestContext, requireIdempotencyKey } from '../../shared/http/request-context.js';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type {
  ledgerQuery,
  listOwnerBalancesQuery,
  ownerIdParams,
  payoutIdParams,
  recordSettlementBody,
  reverseSettlementBody,
} from './finance.schema.js';
import { getOwnerLedger, listOwnerBalances, recordSettlement, reverseSettlement } from './finance.service.js';

export const financeAdminController = {
  listBalances: async (req: ValidatedRequest<{ query: typeof listOwnerBalancesQuery }>, res: Response) => {
    const { items, meta } = await listOwnerBalances(req.query);
    sendPage(res, items, meta);
  },

  ownerLedger: async (req: ValidatedRequest<{ params: typeof ownerIdParams; query: typeof ledgerQuery }>, res: Response) => {
    const { meta, ...ledger } = await getOwnerLedger(req.params.ownerId, req.query);
    res.status(200).json({ data: ledger, meta });
  },

  recordSettlement: async (req: ValidatedRequest<{ body: typeof recordSettlementBody }>, res: Response) => {
    const key = requireIdempotencyKey(req);
    const result = await recordSettlement(getRequestContext(req), key, req.body);
    sendData(res, result, result.replayed ? 200 : 201);
  },

  reverseSettlement: async (req: ValidatedRequest<{ params: typeof payoutIdParams; body: typeof reverseSettlementBody }>, res: Response) => {
    const key = requireIdempotencyKey(req);
    const result = await reverseSettlement(getRequestContext(req), key, req.params.payoutId, req.body.reason);
    sendData(res, result, result.replayed ? 200 : 201);
  },
};
