import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { bookingAdminController as c } from './booking.admin.controller.js';
import { bookingIdParams, cancelBookingBody, listBookingsQuery } from './booking.schema.js';

export function bookingAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Bookings')
    .route({ method: 'get', path: '/', summary: 'List/filter bookings', schemas: { query: listBookingsQuery } }, c.list)
    .route({ method: 'get', path: '/:bookingId', summary: 'Booking details with payment attempts', schemas: { params: bookingIdParams } }, c.get)
    .route(
      {
        method: 'post',
        path: '/:bookingId/cancel',
        summary: 'Cancel a booking (dispute resolution)',
        description: '[PCC B5] Allowed from pending_payment, payment_submitted, confirmed. Releases the seat; refunds for paid bookings happen offline.',
        schemas: { params: bookingIdParams, body: cancelBookingBody },
      },
      c.cancel,
    ).router;
}
