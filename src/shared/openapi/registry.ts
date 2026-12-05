import { extendZodWithOpenApi, OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z, type ZodType } from 'zod';
import { ERROR_CODES, type ErrorCode } from '../errors/error-codes.js';

// Adds `.openapi()` to Zod schemas; required by registry.register(). Idempotent.
extendZodWithOpenApi(z);

/**
 * Shared OpenAPI registry. Each module registers its paths in `<module>.openapi.ts`, which its
 * routes file imports, so documentation cannot exist for a route that is not mounted.
 */
export const registry = new OpenAPIRegistry();

registry.registerComponent('securitySchemes', 'bearerAuth', {
  type: 'http',
  scheme: 'bearer',
  bearerFormat: 'JWT',
  description: 'Access token from the auth endpoints (Phase 2).',
});

export const ErrorResponseSchema = registry.register(
  'ErrorResponse',
  z.object({
    error: z.object({
      code: z.enum(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]),
      message: z.string(),
      details: z.unknown().optional(),
      requestId: z.string(),
    }),
  }),
);

/** Wraps a payload schema in the success envelope `{ data: ... }`. */
export function dataEnvelope<T extends ZodType>(schema: T) {
  return z.object({ data: schema });
}

/** Standard error response entry for registerPath `responses`. */
export function errorResponse(description: string) {
  return { description, content: { 'application/json': { schema: ErrorResponseSchema } } };
}
