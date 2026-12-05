import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { paymentAdminController as c } from './payment.admin.controller.js';
import { listPaymentsQuery, paymentIdParams } from './payment.schema.js';

export function paymentAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Payments')
    .route(
      {
        method: 'get',
        path: '/',
        summary: 'List/filter payment attempts',
        description:
          'Use overdue=true for claims awaiting vendor verification past the SLA. Payments received after the seat was re-assigned are flagged on the booking: GET /admin/bookings?needsResolution=true.',
        schemas: { query: listPaymentsQuery },
      },
      c.list,
    )
    .route({ method: 'get', path: '/:paymentId', summary: 'Payment details', schemas: { params: paymentIdParams } }, c.get).router;
}
