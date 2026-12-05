import type { RequestHandler } from 'express';
import { rateLimit, type AugmentedRequest } from 'express-rate-limit';
import { AppError } from '../errors/app-error.js';

export interface RateLimitOptions {
  windowMs: number;
  limit: number;
  /** Skips limiting entirely (used for tests). */
  disabled?: boolean;
}

/**
 * Per-IP limiter with the in-memory store. Correct for a single Render instance; switch to a
 * shared store before scaling horizontally. Requires `trust proxy` to be set correctly,
 * otherwise every client shares the proxy's IP.
 */
export function createRateLimiter({ windowMs, limit, disabled = false }: RateLimitOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => disabled,
    handler: (req, res, next) => {
      const resetTime = (req as AugmentedRequest).rateLimit?.resetTime;
      if (resetTime !== undefined) {
        const seconds = Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000));
        res.setHeader('Retry-After', String(seconds));
      }
      next(new AppError('RATE_LIMITED'));
    },
  });
}
