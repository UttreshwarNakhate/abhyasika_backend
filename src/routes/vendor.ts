import { Router } from 'express';
import { libraryVendorRoutes } from '../modules/libraries/library.vendor.routes.js';
import { ownerProfileRoutes, ownerRegistrationRoutes } from '../modules/owners/owner.vendor.routes.js';
import { seatVendorRoutes } from '../modules/seats/seat.vendor.routes.js';
import { authenticate, requireRole } from '../shared/middleware/authenticate.js';

export const VENDOR_BASE_PATH = '/api/v1/owner';

/**
 * Vendor (library owner) surface. Everything requires login. Registration is open to any
 * logged-in user; every other route requires the owner role, applied once here.
 * Resource ownership (own library only) is enforced in the services.
 */
export function createVendorRouter(): Router {
  const router = Router();
  router.use(authenticate);
  router.use(ownerRegistrationRoutes(VENDOR_BASE_PATH));

  router.use(requireRole('owner'));
  router.use(ownerProfileRoutes(VENDOR_BASE_PATH));
  router.use('/libraries', libraryVendorRoutes(`${VENDOR_BASE_PATH}/libraries`));
  router.use('/libraries', seatVendorRoutes(`${VENDOR_BASE_PATH}/libraries`));
  return router;
}
