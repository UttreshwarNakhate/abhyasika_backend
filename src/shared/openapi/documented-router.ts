import type { RouteConfig } from '@asteasolutions/zod-to-openapi';
import { Router, type NextFunction, type Response } from 'express';
import { z } from 'zod';
import { validated, type RequestSchemas, type ValidatedRequest } from '../middleware/validate.js';
import { errorResponse, registry } from './registry.js';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';

export interface RouteDefinition<S extends RequestSchemas> {
  method: Method;
  /** Express path relative to the router, e.g. '/:ownerId/approve'. */
  path: string;
  summary: string;
  description?: string;
  schemas: S;
  /** Documented success status (the handler still sets the real one). */
  successStatus?: 200 | 201;
  /** Documents the mandatory Idempotency-Key header. */
  idempotent?: boolean;
  /** No bearer token required (login, refresh). */
  public?: boolean;
}

const documented = new Set<string>();

function toOpenApiPath(path: string): string {
  return path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

/**
 * A Router that registers every route in Express and in the OpenAPI registry from the same Zod
 * schemas, so documentation cannot drift from validation. Authentication is applied by the
 * surface router (routes/admin.ts, ...), and documented here as bearerAuth.
 */
export class DocumentedRouter {
  readonly router: Router = Router();

  constructor(
    private readonly basePath: string,
    private readonly tag: string,
  ) {}

  route<S extends RequestSchemas>(
    def: RouteDefinition<S>,
    handler: (req: ValidatedRequest<S>, res: Response, next: NextFunction) => unknown,
  ): this {
    this.document(def);
    this.router[def.method](def.path, ...validated(def.schemas, handler));
    return this;
  }

  private document<S extends RequestSchemas>(def: RouteDefinition<S>): void {
    const fullPath = `${this.basePath}${def.path === '/' ? '' : toOpenApiPath(def.path)}`;
    const id = `${def.method} ${fullPath}`;
    if (documented.has(id)) return; // routers are rebuilt per app instance (tests)
    documented.add(id);

    const request: RouteConfig['request'] = {};
    if (def.schemas.params !== undefined) request.params = def.schemas.params as z.ZodObject;
    if (def.schemas.query !== undefined) request.query = def.schemas.query as z.ZodObject;
    if (def.idempotent === true) request.headers = z.object({ 'idempotency-key': z.string().min(8).max(64) });
    if (def.schemas.body !== undefined) {
      request.body = { content: { 'application/json': { schema: def.schemas.body } } };
    }

    registry.registerPath({
      method: def.method,
      path: fullPath,
      tags: [this.tag],
      summary: def.summary,
      ...(def.description !== undefined && { description: def.description }),
      security: def.public === true ? [] : [{ bearerAuth: [] }],
      request,
      responses: {
        [def.successStatus ?? 200]: {
          description: 'Success. Body: { data } or { data, meta } for lists.',
          content: { 'application/json': { schema: z.object({ data: z.unknown() }) } },
        },
        400: errorResponse('Validation failed'),
        401: errorResponse(def.public === true ? 'Invalid or expired credentials' : 'Missing, invalid or revoked access token'),
        ...(def.public !== true && { 403: errorResponse('Authenticated but not allowed') }),
        404: errorResponse('Resource not found'),
        409: errorResponse('Conflict with current state'),
        429: errorResponse('Rate limited (see Retry-After)'),
      },
    });
  }
}
