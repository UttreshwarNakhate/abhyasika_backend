import { Router } from 'express';
import { catalogPublicRoutes } from '../modules/catalog/catalog.public.routes.js';

export const PUBLIC_BASE_PATH = '/api/v1';

/**
 * Public surface (student app before login, website). No authentication; the global per-IP rate
 * limiter in app.ts applies. Only data meant for anyone may be served here.
 */
export function createPublicRouter(): Router {
  const router = Router();
  router.use(catalogPublicRoutes(PUBLIC_BASE_PATH));
  return router;
}
