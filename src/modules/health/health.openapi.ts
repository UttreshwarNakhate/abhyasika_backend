import { z } from 'zod';
import { dataEnvelope, errorResponse, registry } from '../../shared/openapi/registry.js';

export const HealthStatusSchema = z.object({
  status: z.literal('ok'),
  checks: z.record(z.string(), z.literal('ok')).optional(),
});

registry.registerPath({
  method: 'get',
  path: '/health/live',
  tags: ['Health'],
  summary: 'Liveness probe: the process is up. Does not touch the database.',
  responses: {
    200: { description: 'Alive', content: { 'application/json': { schema: dataEnvelope(HealthStatusSchema) } } },
  },
});

registry.registerPath({
  method: 'get',
  path: '/health/ready',
  tags: ['Health'],
  summary: 'Readiness probe: the API can reach PostgreSQL.',
  responses: {
    200: { description: 'Ready', content: { 'application/json': { schema: dataEnvelope(HealthStatusSchema) } } },
    503: errorResponse('Database unreachable'),
  },
});
