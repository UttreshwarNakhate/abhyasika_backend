import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../errors/app-error.js';
import { toAppError } from '../errors/translate-error.js';
import { getRequestId } from './request-id.js';

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError('ROUTE_NOT_FOUND', { message: `Route ${req.method} ${req.path} not found` }));
};

/**
 * Last middleware. Produces the error envelope:
 *   { "error": { "code", "message", "details"?, "requestId" } }
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const appError = toAppError(err);

  if (appError.status >= 500) {
    // pino-http writes the completion log line at error level and attaches res.err,
    // so the failure is logged once, with request context and the original error.
    res.err = err instanceof Error ? err : new Error(String(err));
  } else {
    req.log?.debug({ code: appError.code }, 'Client error');
  }

  if (appError.retryAfterSeconds !== undefined) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil(appError.retryAfterSeconds))));
  }

  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details !== undefined && { details: appError.details }),
      requestId: getRequestId(req),
    },
  });
};
