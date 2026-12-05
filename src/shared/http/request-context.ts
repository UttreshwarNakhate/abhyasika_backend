import type { Request } from 'express';
import type { Actor } from '../auth/actor.js';
import { AppError } from '../errors/app-error.js';
import { getRequestId } from '../middleware/request-id.js';

/**
 * Everything a service needs to know about the caller. Passed explicitly (no hidden globals),
 * so services are easy to test and audit stamps / audit logs are always attributable.
 */
export interface RequestContext {
  actor: Actor;
  requestId: string;
  ip: string | null;
}

/** Works with any request shape (plain or validated): only these members are needed. */
export type ContextSource = Pick<Request, 'actor' | 'id' | 'ip' | 'get'>;

export function getRequestContext(req: ContextSource): RequestContext {
  if (req.actor === undefined) throw new AppError('UNAUTHENTICATED');
  return { actor: req.actor, requestId: getRequestId(req), ip: req.ip ?? null };
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;

/** Reads the mandatory `Idempotency-Key` header used by money-moving endpoints. */
export function requireIdempotencyKey(req: ContextSource): string {
  const key = req.get('idempotency-key');
  if (key === undefined || !IDEMPOTENCY_KEY.test(key)) {
    throw new AppError('IDEMPOTENCY_KEY_REQUIRED');
  }
  return key;
}
