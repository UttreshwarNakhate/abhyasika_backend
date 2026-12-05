import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { ownerAdminController as c } from './owner.admin.controller.js';
import { listOwnersQuery, optionalReasonBody, ownerIdParams, requiredReasonBody } from './owner.schema.js';

export function ownerAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Owners')
    .route(
      { method: 'get', path: '/', summary: 'List owners (review queue: oldest first)', schemas: { query: listOwnersQuery } },
      c.list,
    )
    .route({ method: 'get', path: '/:ownerId', summary: 'Owner details', schemas: { params: ownerIdParams } }, c.get)
    .route(
      { method: 'post', path: '/:ownerId/approve', summary: 'Approve owner (pending → approved)', schemas: { params: ownerIdParams, body: optionalReasonBody } },
      c.approve,
    )
    .route(
      { method: 'post', path: '/:ownerId/reject', summary: 'Reject owner (pending → rejected)', schemas: { params: ownerIdParams, body: requiredReasonBody } },
      c.reject,
    )
    .route(
      { method: 'post', path: '/:ownerId/suspend', summary: 'Suspend owner (approved → suspended)', schemas: { params: ownerIdParams, body: requiredReasonBody } },
      c.suspend,
    )
    .route(
      { method: 'post', path: '/:ownerId/reinstate', summary: 'Reinstate owner (suspended → approved)', schemas: { params: ownerIdParams, body: optionalReasonBody } },
      c.reinstate,
    ).router;
}
