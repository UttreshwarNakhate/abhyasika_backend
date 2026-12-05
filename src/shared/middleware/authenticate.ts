import type { RequestHandler } from 'express';
import { verifyAccessToken } from '../auth/access-token.js';
import type { RoleCode } from '../auth/actor.js';
import { lookupActiveSession, type SessionLookup } from '../auth/session-lookup.js';
import { AppError } from '../errors/app-error.js';

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/;

/**
 * Verifies the bearer access token and the backing session, then sets req.actor.
 * Every failure is the same generic 401 so callers cannot probe why a token was rejected.
 */
export function createAuthenticate(lookup: SessionLookup = lookupActiveSession): RequestHandler {
  return async (req, res, next) => {
    const unauthenticated = () => {
      res.setHeader('WWW-Authenticate', 'Bearer');
      next(new AppError('UNAUTHENTICATED'));
    };

    const match = BEARER.exec(req.get('authorization') ?? '');
    if (match?.[1] === undefined) return unauthenticated();

    const subject = await verifyAccessToken(match[1]);
    if (subject === null) return unauthenticated();

    const session = await lookup(subject.sessionId, subject.userId);
    if (session === null) return unauthenticated();

    req.actor = { userId: session.userId, sessionId: subject.sessionId, roles: session.roles };
    next();
  };
}

export const authenticate = createAuthenticate();

/** Must run after authenticate. Records which role the route is being used under. */
export function requireRole(role: RoleCode): RequestHandler {
  return (req, _res, next) => {
    if (req.actor === undefined) {
      next(new AppError('UNAUTHENTICATED'));
      return;
    }
    if (!req.actor.roles.includes(role)) {
      next(new AppError('FORBIDDEN'));
      return;
    }
    req.actor = { ...req.actor, actingRole: role };
    next();
  };
}
