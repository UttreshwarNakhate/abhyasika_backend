import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { libraryAdminController as c } from './library.admin.controller.js';
import { libraryIdParams, listLibrariesQuery, optionalReasonBody, requiredReasonBody } from './library.schema.js';

export function libraryAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Libraries')
    .route({ method: 'get', path: '/', summary: 'List libraries (review queue: oldest first)', schemas: { query: listLibrariesQuery } }, c.list)
    .route({ method: 'get', path: '/:libraryId', summary: 'Library details with prices and seat summary', schemas: { params: libraryIdParams } }, c.get)
    .route(
      {
        method: 'post',
        path: '/:libraryId/approve',
        summary: 'Approve library (pending → approved)',
        description: 'Requires an approved owner, active seats, a price for every seat type in every accepted payment mode, and a UPI ID/QR for online payments. Returns 422 LIBRARY_INCOMPLETE with every problem otherwise.',
        schemas: { params: libraryIdParams, body: optionalReasonBody },
      },
      c.approve,
    )
    .route(
      { method: 'post', path: '/:libraryId/reject', summary: 'Reject library (pending → rejected)', schemas: { params: libraryIdParams, body: requiredReasonBody } },
      c.reject,
    )
    .route(
      { method: 'post', path: '/:libraryId/suspend', summary: 'Suspend library (approved → suspended)', schemas: { params: libraryIdParams, body: requiredReasonBody } },
      c.suspend,
    )
    .route(
      { method: 'post', path: '/:libraryId/reinstate', summary: 'Reinstate library (suspended → approved, re-checks readiness)', schemas: { params: libraryIdParams, body: optionalReasonBody } },
      c.reinstate,
    ).router;
}
