import type { Request, Response } from 'express';
import { getRequestContext } from '../../shared/http/request-context.js';
import { sendData } from '../../shared/http/response.js';
import type { ValidatedRequest } from '../../shared/middleware/validate.js';
import type { refreshBody, requestOtpBody, verifyOtpBody } from './auth.schema.js';
import { logout, logoutAll, refreshSession, requestOtp, verifyOtp, type AuthDependencies, type ClientInfo } from './auth.service.js';

function clientInfo(req: Pick<Request, 'ip' | 'get'>): ClientInfo {
  return { ip: req.ip ?? null, userAgent: req.get('user-agent')?.slice(0, 512) ?? null };
}

export function createAuthController(deps: AuthDependencies) {
  return {
    requestOtp: async (req: ValidatedRequest<{ body: typeof requestOtpBody }>, res: Response) => {
      sendData(res, await requestOtp(deps, req.body.phone, clientInfo(req)));
    },

    verifyOtp: async (req: ValidatedRequest<{ body: typeof verifyOtpBody }>, res: Response) => {
      sendData(res, await verifyOtp(deps, req.body.phone, req.body.code, clientInfo(req)));
    },

    refresh: async (req: ValidatedRequest<{ body: typeof refreshBody }>, res: Response) => {
      sendData(res, await refreshSession(deps, req.body.refreshToken, clientInfo(req)));
    },

    logout: async (req: ValidatedRequest<object>, res: Response) => {
      await logout(getRequestContext(req));
      res.status(204).end();
    },

    logoutAll: async (req: ValidatedRequest<object>, res: Response) => {
      await logoutAll(getRequestContext(req));
      res.status(204).end();
    },
  };
}
