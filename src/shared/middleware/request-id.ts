import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';

// Accept a caller-supplied id only if it is short and log-safe; otherwise generate one.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,64}$/;

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.get(REQUEST_ID_HEADER);
  const id = incoming !== undefined && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
  req.id = id;
  res.setHeader(REQUEST_ID_HEADER, id);
  next();
};

/** The id assigned by `requestId` (pino-http types req.id loosely as string | number | object). */
export function getRequestId(req: { id: unknown }): string {
  return typeof req.id === 'string' ? req.id : 'unknown';
}
