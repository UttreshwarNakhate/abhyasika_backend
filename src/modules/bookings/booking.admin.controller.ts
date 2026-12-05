import type { Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData, sendPage } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { bookingIdParams, cancelBookingBody, listBookingsQuery } from './booking.schema.js';
import { cancelBookingByAdmin, getBooking, listBookings } from './booking.service.js';

export const bookingAdminController = {
  list: async (req: ValidatedRequest<{ query: typeof listBookingsQuery }>, res: Response) => {
    const { items, meta } = await listBookings(req.query);
    sendPage(res, items, meta);
  },

  get: async (req: ValidatedRequest<{ params: typeof bookingIdParams }>, res: Response) => {
    sendData(res, await getBooking(req.params.bookingId));
  },

  cancel: async (req: ValidatedRequest<{ params: typeof bookingIdParams; body: typeof cancelBookingBody }>, res: Response) => {
    sendData(res, await cancelBookingByAdmin(getRequestContext(req), req.params.bookingId, req.body.reason));
  },
};
