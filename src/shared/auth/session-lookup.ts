import { prisma } from '../../db/prisma.js';
import { isRoleCode, type RoleCode } from './actor.js';

export interface ActiveSession {
  userId: string;
  roles: RoleCode[];
}

/** (loginId, userId) → active session, or null. loginId = auth_sessions.family_id. */
export type SessionLookup = (loginId: string, userId: string) => Promise<ActiveSession | null>;

/**
 * A login (one OTP verification) is a family of refresh-token rows: every refresh rotates to a
 * new row and revokes the previous one. The login is valid while it still has a live row.
 * Rotation therefore never invalidates in-flight access tokens, while logout, logout-all,
 * refresh-token reuse and user deactivation (which revoke every row) take effect immediately.
 *
 * One indexed query per authenticated request; roles come from the database, not the token.
 */
export const lookupActiveSession: SessionLookup = async (loginId, userId) => {
  const session = await prisma.authSession.findFirst({
    where: { familyId: loginId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { user: { select: { isActive: true, roles: { select: { roleCode: true } } } } },
  });
  if (session === null || !session.user.isActive) return null;
  return { userId, roles: session.user.roles.map((r) => r.roleCode).filter(isRoleCode) };
};
