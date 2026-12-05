import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { userAdminController as c } from './user.admin.controller.js';
import { listUsersQuery, userIdParams, userStatusBody } from './user.schema.js';

export function userAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Users')
    .route({ method: 'get', path: '/', summary: 'List/search users (students, owners, admins)', schemas: { query: listUsersQuery } }, c.list)
    .route({ method: 'get', path: '/:userId', summary: 'User details', schemas: { params: userIdParams } }, c.get)
    .route(
      {
        method: 'post',
        path: '/:userId/deactivate',
        summary: 'Deactivate a user and revoke all sessions',
        schemas: { params: userIdParams, body: userStatusBody },
      },
      c.deactivate,
    )
    .route(
      { method: 'post', path: '/:userId/activate', summary: 'Re-activate a user', schemas: { params: userIdParams, body: userStatusBody } },
      c.activate,
    ).router;
}
