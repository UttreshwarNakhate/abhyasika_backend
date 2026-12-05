import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { dashboardAdminController as c } from './dashboard.admin.controller.js';

export function dashboardAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Dashboard').route(
    { method: 'get', path: '/', summary: 'Platform statistics, review queues and money position', schemas: {} },
    c.get,
  ).router;
}
