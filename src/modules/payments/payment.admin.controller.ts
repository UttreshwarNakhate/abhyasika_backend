import type { Response } from 'express';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { listPaymentsQuery, paymentIdParams } from './payment.schema.js';
import { getPayment, listPayments } from './payment.service.js';

export const paymentAdminController = {
  list: async (req: ValidatedRequest<{ query: typeof listPaymentsQuery }>, res: Response) => {
    const { items, meta } = await listPayments(req.query);
    sendPage(res, items, meta);
  },

  get: async (req: ValidatedRequest<{ params: typeof paymentIdParams }>, res: Response) => {
    sendData(res, await getPayment(req.params.paymentId));
  },
};
