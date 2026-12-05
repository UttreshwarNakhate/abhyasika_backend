import { Router } from 'express';
import { auditAdminRoutes } from '../modules/audit/audit.admin.routes.js';
import { bookingAdminRoutes } from '../modules/bookings/booking.admin.routes.js';
import { dashboardAdminRoutes } from '../modules/dashboard/dashboard.admin.routes.js';
import { financeAdminRoutes } from '../modules/finance/finance.admin.routes.js';
import { libraryAdminRoutes } from '../modules/libraries/library.admin.routes.js';
import { ownerAdminRoutes } from '../modules/owners/owner.admin.routes.js';
import { paymentAdminRoutes } from '../modules/payments/payment.admin.routes.js';
import { settingsAdminRoutes } from '../modules/settings/settings.admin.routes.js';
import { userAdminRoutes } from '../modules/users/user.admin.routes.js';
import { authenticate, requireRole } from '../shared/middleware/authenticate.js';

export const ADMIN_BASE_PATH = '/api/v1/admin';

/**
 * Admin surface (admin web panel). Authentication and the admin role check are applied once,
 * here, for every route below. Each domain module contributes its admin routes; business
 * logic stays in the domain services so vendor/student surfaces reuse the same rules.
 */
export function createAdminRouter(): Router {
  const router = Router();
  router.use(authenticate, requireRole('admin'));

  const mount = (path: string, routes: (basePath: string) => Router) => {
    router.use(path, routes(`${ADMIN_BASE_PATH}${path}`));
  };

  mount('/dashboard', dashboardAdminRoutes);
  mount('/users', userAdminRoutes);
  mount('/owners', ownerAdminRoutes);
  mount('/libraries', libraryAdminRoutes);
  mount('/bookings', bookingAdminRoutes);
  mount('/payments', paymentAdminRoutes);
  mount('/finance', financeAdminRoutes);
  mount('/settings', settingsAdminRoutes);
  mount('/audit-logs', auditAdminRoutes);

  return router;
}
