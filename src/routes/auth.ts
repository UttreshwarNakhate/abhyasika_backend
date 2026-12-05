import { Router } from 'express';
import { authRoutes } from '../modules/auth/auth.routes.js';
import type { AuthDependencies } from '../modules/auth/auth.service.js';
import { userAccountRoutes } from '../modules/users/user.account.routes.js';
import { authenticate } from '../shared/middleware/authenticate.js';

export const AUTH_BASE_PATH = '/api/v1/auth';
export const ACCOUNT_BASE_PATH = '/api/v1/me';

/** Login, refresh and logout. Mostly public; logout routes authenticate themselves. */
export function createAuthRouter(deps: AuthDependencies): Router {
  return authRoutes(AUTH_BASE_PATH, deps);
}

/** The caller's own account, for any authenticated role. */
export function createAccountRouter(): Router {
  const router = Router();
  router.use(authenticate);
  router.use(userAccountRoutes(ACCOUNT_BASE_PATH));
  return router;
}
