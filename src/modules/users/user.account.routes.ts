import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { userAccountController as c } from './user.account.controller.js';
import { registerDeviceBody, unregisterDeviceBody, updateMeBody } from './user.account.schema.js';

/** Mounted at /api/v1/me for any authenticated user (student, owner or admin). */
export function userAccountRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Account')
    .route({ method: 'get', path: '/', summary: 'My profile, roles and owner status', schemas: {} }, c.get)
    .route(
      { method: 'patch', path: '/', summary: 'Update my name and/or email', schemas: { body: updateMeBody } },
      c.update,
    )
    .route(
      { method: 'post', path: '/device-tokens', summary: 'Register this device for push notifications', schemas: { body: registerDeviceBody } },
      c.registerDevice,
    )
    .route(
      { method: 'delete', path: '/device-tokens', summary: 'Unregister a device (e.g. on logout)', schemas: { body: unregisterDeviceBody } },
      c.unregisterDevice,
    ).router;
}
