import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { ownerVendorController as c } from './owner.vendor.controller.js';
import { registerOwnerBody, updateOwnerProfileBody } from './owner.schema.js';

/** POST /owner/register: for any authenticated user (the owner role does not exist yet). */
export function ownerRegistrationRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Owner · Account').route(
    {
      method: 'post',
      path: '/register',
      summary: 'Register as a library owner (adds the owner role, profile pending admin approval)',
      description:
        'Any logged-in user may apply. A rejected owner may apply again. 409 OWNER_ALREADY_REGISTERED otherwise. A library draft can be prepared before approval; submitting it requires approval.',
      schemas: { body: registerOwnerBody },
      successStatus: 201,
    },
    c.register,
  ).router;
}

/** The owner's own profile (owner role required). */
export function ownerProfileRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Owner · Account')
    .route({ method: 'get', path: '/profile', summary: 'My owner profile, approval status and library', schemas: {} }, c.getProfile)
    .route(
      { method: 'patch', path: '/profile', summary: 'Update my business name (not allowed while suspended)', schemas: { body: updateOwnerProfileBody } },
      c.updateProfile,
    ).router;
}
