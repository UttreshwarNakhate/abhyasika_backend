import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { pingDatabase } from './db/prisma.js';
import { createOtpSender } from './modules/auth/otp-sender.js';
import { createHealthRouter, type HealthDependencies } from './modules/health/health.routes.js';
import { createApiV1Router, type ApiDependencies } from './routes/index.js';
import { bigintJsonReplacer } from './shared/http/response.js';
import { errorHandler, notFoundHandler } from './shared/middleware/error-handler.js';
import { httpLogger } from './shared/middleware/http-logger.js';
import { createRateLimiter } from './shared/middleware/rate-limit.js';
import { requestId } from './shared/middleware/request-id.js';
import { createDocsRouter } from './shared/openapi/docs.routes.js';

export const JSON_BODY_LIMIT = '100kb';

export type AppDependencies = HealthDependencies & ApiDependencies;

export function createApp(deps: Partial<AppDependencies> = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  // Render terminates TLS at its proxy; without this req.ip is the proxy and rate limits break.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.set('json replacer', bigintJsonReplacer);

  // Order matters: request id first so every later log line and error carries it.
  app.use(requestId);
  app.use(httpLogger);
  app.use(helmet());
  app.use(
    cors({
      // Requests without an Origin header (mobile apps, server-to-server) are not CORS requests.
      // Disallowed origins simply get no CORS headers; the browser blocks the response.
      origin: env.CORS_ORIGINS,
      credentials: false,
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: JSON_BODY_LIMIT }));

  // Health checks are mounted before the rate limiter so frequent probes are never throttled.
  app.use(createHealthRouter({ checkDatabase: deps.checkDatabase ?? pingDatabase }));

  app.use(
    createRateLimiter({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      limit: env.RATE_LIMIT_MAX,
      disabled: env.NODE_ENV === 'test',
    }),
  );

  if (env.API_DOCS_ENABLED) app.use('/docs', createDocsRouter());
  app.use('/api/v1', createApiV1Router({ otpSender: deps.otpSender ?? createOtpSender(), ...(deps.now && { now: deps.now }) }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
