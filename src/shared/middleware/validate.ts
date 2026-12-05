import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { z, ZodType } from 'zod';
import { AppError } from '../errors/app-error.js';
import { zodIssuesToDetails, type ValidationIssue } from '../errors/translate-error.js';

export interface RequestSchemas {
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
}

const PARTS = ['params', 'query', 'body'] as const;

type Parsed<T, Fallback> = T extends ZodType ? z.output<T> : Fallback;

/** Request whose params/query/body have the types produced by the given schemas. */
export type ValidatedRequest<S extends RequestSchemas> = Request<
  Parsed<S['params'], Record<string, string>>,
  unknown,
  Parsed<S['body'], unknown>,
  Parsed<S['query'], Record<string, unknown>>
>;

/**
 * Validates and replaces req.params / req.query / req.body with the parsed (coerced, stripped)
 * values. All parts are checked so the client gets every problem in one response.
 * Prefer `validated()` in routes; it also types the handler.
 */
export function validate(schemas: RequestSchemas): RequestHandler {
  return (req, _res, next) => {
    const issues: ValidationIssue[] = [];

    for (const part of PARTS) {
      const schema = schemas[part];
      if (schema === undefined) continue;

      const result = schema.safeParse(req[part]);
      if (!result.success) {
        issues.push(...zodIssuesToDetails(result.error, part));
        continue;
      }

      if (part === 'query') {
        // Express 5 exposes req.query as a getter on the prototype; shadow it on the instance.
        Object.defineProperty(req, 'query', { value: result.data, writable: true, configurable: true, enumerable: true });
      } else {
        req[part] = result.data;
      }
    }

    if (issues.length > 0) {
      next(new AppError('VALIDATION_FAILED', { details: issues }));
      return;
    }
    next();
  };
}

/**
 * Route helper: validation middleware followed by a handler whose request is typed from the
 * schemas. Usage:
 *   router.post('/libraries/:libraryId/seats', ...validated({ params, body }, controller.create));
 * The cast is sound because `validate` has already replaced params/query/body with parsed values.
 */
export function validated<S extends RequestSchemas>(
  schemas: S,
  handler: (req: ValidatedRequest<S>, res: Response, next: NextFunction) => unknown,
): [RequestHandler, RequestHandler] {
  return [validate(schemas), handler as unknown as RequestHandler];
}
