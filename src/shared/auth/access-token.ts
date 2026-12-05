import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { env } from '../../config/env.js';

const key = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const ALGORITHM = 'HS256';

export interface AccessTokenSubject {
  userId: string;
  sessionId: string;
}

const claimsSchema = z.object({ sub: z.uuid(), sid: z.uuid() });

/**
 * Short-lived access token. Carries identity only (user + session); roles and account status
 * are checked against the database on every request. Issued by the auth module (Phase 2).
 */
export async function signAccessToken(
  { userId, sessionId }: AccessTokenSubject,
  ttlSeconds: number = env.ACCESS_TOKEN_TTL_SECONDS,
): Promise<string> {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT' })
    .setSubject(userId)
    .setIssuer(env.JWT_ISSUER)
    .setAudience(env.JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key);
}

/** Returns null for any invalid, expired, tampered or malformed token. */
export async function verifyAccessToken(token: string): Promise<AccessTokenSubject | null> {
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: [ALGORITHM],
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
      typ: 'JWT',
    });
    const claims = claimsSchema.safeParse(payload);
    return claims.success ? { userId: claims.data.sub, sessionId: claims.data.sid } : null;
  } catch {
    return null;
  }
}
