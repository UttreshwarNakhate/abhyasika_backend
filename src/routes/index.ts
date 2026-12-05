import { Router } from 'express';
import type { AuthDependencies } from '../modules/auth/auth.service.js';
import { createAdminRouter } from './admin.js';
import { createAccountRouter, createAuthRouter } from './auth.js';

export type ApiDependencies = AuthDependencies;

/**
 * Versioned API, mounted at /api/v1. One router per client surface:
 *   /auth    → login / refresh / logout (all clients)   (routes/auth.ts)
 *   /me      → own account (any authenticated role)     (routes/auth.ts)
 *   /admin   → admin web panel                          (routes/admin.ts)
 *   /owner   → vendor web panel                         (routes/vendor.ts, next)
 *   /…       → student app + public search              (routes/student.ts, routes/public.ts, later)
 */
export function createApiV1Router(deps: ApiDependencies): Router {
  const router = Router();
  router.use('/auth', createAuthRouter(deps));
  router.use('/me', createAccountRouter());
  router.use('/admin', createAdminRouter());
  return router;
}
