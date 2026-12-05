import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { signAccessToken, verifyAccessToken } from '../auth/access-token.js';
import type { SessionLookup } from '../auth/session-lookup.js';
import { createAuthenticate, requireRole } from './authenticate.js';
import { errorHandler } from './error-handler.js';
import { requestId } from './request-id.js';

const USER = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';

function appWith(lookup: SessionLookup, role?: 'admin' | 'student') {
  const app = express();
  app.use(requestId);
  app.use(createAuthenticate(lookup));
  if (role) app.use(requireRole(role));
  app.get('/me', (req, res) => {
    res.json({ actor: req.actor });
  });
  app.use(errorHandler);
  return app;
}

describe('access tokens', () => {
  it('round-trips user and session ids', async () => {
    const token = await signAccessToken({ userId: USER, sessionId: SESSION });
    expect(await verifyAccessToken(token)).toEqual({ userId: USER, sessionId: SESSION });
  });

  it('rejects tampered, foreign and malformed tokens', async () => {
    const token = await signAccessToken({ userId: USER, sessionId: SESSION });
    const [h, p, s] = token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: USER, sid: SESSION, roles: ['admin'] })).toString('base64url');
    expect(await verifyAccessToken(`${h}.${forgedPayload}.${s}`)).toBeNull();
    expect(await verifyAccessToken(`${h}.${p}.${s?.slice(0, -2)}xx`)).toBeNull();
    expect(await verifyAccessToken('not-a-jwt')).toBeNull();
    // alg=none must never be accepted
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${p}.`;
    expect(await verifyAccessToken(none)).toBeNull();
  });
});

describe('authenticate', () => {
  it('returns 401 with WWW-Authenticate when the header is missing or malformed', async () => {
    const lookup = vi.fn<SessionLookup>();
    for (const header of [undefined, 'Basic abc', 'Bearer', 'Bearer a b']) {
      const req = request(appWith(lookup)).get('/me');
      const res = header === undefined ? await req : await req.set('Authorization', header);
      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer');
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    }
    expect(lookup).not.toHaveBeenCalled();
  });

  it('returns 401 when the session is revoked/expired or the user is inactive', async () => {
    const token = await signAccessToken({ userId: USER, sessionId: SESSION });
    const lookup = vi.fn<SessionLookup>().mockResolvedValue(null);
    const res = await request(appWith(lookup)).get('/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(lookup).toHaveBeenCalledWith(SESSION, USER);
  });

  it('sets req.actor with roles from the session lookup, not from the token', async () => {
    const token = await signAccessToken({ userId: USER, sessionId: SESSION });
    const res = await request(appWith(() => Promise.resolve({ userId: USER, roles: ['student'] })))
      .get('/me')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.actor).toEqual({ userId: USER, sessionId: SESSION, roles: ['student'] });
  });
});

describe('requireRole', () => {
  it('returns 403 for an authenticated user without the role', async () => {
    const token = await signAccessToken({ userId: USER, sessionId: SESSION });
    const res = await request(appWith(() => Promise.resolve({ userId: USER, roles: ['student'] }), 'admin'))
      .get('/me')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('records the acting role', async () => {
    const token = await signAccessToken({ userId: USER, sessionId: SESSION });
    const res = await request(appWith(() => Promise.resolve({ userId: USER, roles: ['student', 'admin'] }), 'admin'))
      .get('/me')
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.actor.actingRole).toBe('admin');
  });
});
