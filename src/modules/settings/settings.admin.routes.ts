import type { Router } from 'express';
import { DocumentedRouter } from '../../shared/openapi/documented-router.js';
import { settingsAdminController as c } from './settings.admin.controller.js';
import { updateSettingsBody } from './settings.schema.js';

export function settingsAdminRoutes(basePath: string): Router {
  return new DocumentedRouter(basePath, 'Admin · Settings')
    .route({ method: 'get', path: '/', summary: 'Get effective platform settings', schemas: {} }, c.get)
    .route(
      {
        method: 'patch',
        path: '/',
        summary: 'Update platform settings (audited)',
        description: 'Changes apply to new bookings only; existing bookings keep their financial snapshot.',
        schemas: { body: updateSettingsBody },
      },
      c.update,
    ).router;
}
