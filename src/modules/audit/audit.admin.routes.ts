import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { auditAdminController as c } from './audit.admin.controller.js';
import { listAuditLogsQuery } from './audit.schema.js';

export function auditAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Audit logs').route(
    { method: 'get', path: '/', summary: 'List audit log entries', schemas: { query: listAuditLogsQuery } },
    c.list,
  ).router;
}
