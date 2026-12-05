import type { IncomingMessage, ServerResponse } from 'node:http';
import { pinoHttp } from 'pino-http';
import { logger } from '../../config/logger.js';

const QUIET_PATHS = new Set(['/health/live', '/health/ready']);

/** One structured log line per request. Bodies and query strings are never logged. */
export const httpLogger = pinoHttp({
  logger,
  genReqId: (req) => req.id,
  autoLogging: { ignore: (req) => QUIET_PATHS.has(req.url ?? '') },
  customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => {
    if (err !== undefined || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  serializers: {
    req: (req: { id: unknown; method: string; url: string; remoteAddress?: string }) => ({
      id: req.id,
      method: req.method,
      path: req.url.split('?')[0],
      remoteAddress: req.remoteAddress,
    }),
    res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
  },
});
