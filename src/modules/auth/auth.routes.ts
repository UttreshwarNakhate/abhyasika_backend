import { Router } from 'express';
import { env } from '../../config/env.js';
import { authenticate } from '../../shared/middleware/authenticate.js';
import { createRateLimiter } from '../../shared/middleware/rate-limit.js';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { createAuthController } from './auth.controller.js';
import { refreshBody, requestOtpBody, verifyOtpBody } from './auth.schema.js';
import type { AuthDependencies } from './auth.service.js';

/** Mounted at /api/v1/auth. Login endpoints are public; logout requires the access token. */
export function authRoutes(basePath: string, deps: AuthDependencies): Router {
  const c = createAuthController(deps);

  const publicRoutes = new DocumentedRouter(basePath, 'Auth')
    .route(
      {
        method: 'post',
        path: '/otp/request',
        summary: 'Send a login OTP to an Indian mobile number',
        description:
          'Same response whether or not an account exists. 429 OTP_RATE_LIMITED with Retry-After when the cooldown, per-phone or per-IP hourly limit is hit.',
        schemas: { body: requestOtpBody },
        public: true,
      },
      c.requestOtp,
    )
    .route(
      {
        method: 'post',
        path: '/otp/verify',
        summary: 'Verify the OTP and log in (creates a student account on first login)',
        description: 'Returns an access token (short-lived) and a refresh token (single-use, rotated on every refresh).',
        schemas: { body: verifyOtpBody },
        public: true,
      },
      c.verifyOtp,
    )
    .route(
      {
        method: 'post',
        path: '/refresh',
        summary: 'Exchange a refresh token for a new token pair',
        description:
          'Each refresh token works once. Re-using an old one revokes the whole login (401 SESSION_REVOKED). Clients must not refresh in parallel.',
        schemas: { body: refreshBody },
        public: true,
      },
      c.refresh,
    );

  const sessionRoutes = new DocumentedRouter(basePath, 'Auth')
    .route({ method: 'post', path: '/logout', summary: 'Log out of this device (revokes this login)', schemas: {} }, c.logout)
    .route({ method: 'post', path: '/logout-all', summary: 'Log out of every device', schemas: {} }, c.logoutAll);

  const router = Router();
  // Coarse per-IP guard in front of the precise, DB-backed OTP limits.
  router.use(createRateLimiter({ windowMs: 60_000, limit: 20, disabled: env.NODE_ENV === 'test' }));
  router.use(publicRoutes.router);
  router.use(authenticate, sessionRoutes.router);
  return router;
}
