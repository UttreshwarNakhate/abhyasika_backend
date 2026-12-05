import type { SessionRevokeReason } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';

/** Transaction-scoped advisory lock: serialises OTP request/verify per phone, refresh per login. */
export async function advisoryLock(tx: DbClient, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

// ── OTP ────────────────────────────────────────────────────────────────────────

export async function findLatestOtp(db: DbClient, phone: string) {
  return db.otpCode.findFirst({ where: { phone }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
}

/**
 * OTPs in the window plus the oldest one (to tell the client when the window frees up).
 * Sequential on purpose: this runs inside a transaction, which owns a single connection.
 */
export async function oldestOtpSince(db: DbClient, where: { phone: string } | { requestIp: string }, since: Date) {
  const count = await db.otpCode.count({ where: { ...where, createdAt: { gte: since } } });
  const oldest = await db.otpCode.findFirst({
    where: { ...where, createdAt: { gte: since } },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true },
  });
  return { oldest: oldest?.createdAt ?? null, count };
}

export async function insertOtp(db: DbClient, data: { phone: string; codeHash: string; expiresAt: Date; maxAttempts: number; requestIp: string | null }) {
  return db.otpCode.create({ data, select: { id: true } });
}

export async function findLatestUnconsumedOtp(db: DbClient, phone: string) {
  return db.otpCode.findFirst({
    where: { phone, consumedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, codeHash: true, expiresAt: true, attempts: true, maxAttempts: true },
  });
}

export async function incrementOtpAttempts(db: DbClient, otpId: string): Promise<void> {
  await db.otpCode.update({ where: { id: otpId }, data: { attempts: { increment: 1 } } });
}

export async function consumeOtp(db: DbClient, otpId: string): Promise<void> {
  await db.otpCode.update({ where: { id: otpId }, data: { consumedAt: new Date() } });
}

// ── Users ──────────────────────────────────────────────────────────────────────

const authUserSelect = {
  id: true,
  phone: true,
  name: true,
  email: true,
  isActive: true,
  roles: { select: { roleCode: true } },
} as const;

export async function findUserByPhone(db: DbClient, phone: string) {
  return db.user.findUnique({ where: { phone }, select: authUserSelect });
}

/** Self-signup: every new account starts as a student (created_by NULL = self). */
export async function createStudentUser(db: DbClient, phone: string) {
  return db.user.create({
    data: { phone, roles: { create: { roleCode: 'student' } } },
    select: authUserSelect,
  });
}

// ── Sessions (refresh-token rows; family_id = login) ───────────────────────────

export async function insertSession(
  db: DbClient,
  data: { userId: string; familyId: string; refreshTokenHash: string; expiresAt: Date; userAgent: string | null; ip: string | null },
) {
  return db.authSession.create({
    data: { ...data, createdBy: data.userId, updatedBy: data.userId },
    select: { id: true, familyId: true, expiresAt: true },
  });
}

export async function findSessionByTokenHash(db: DbClient, refreshTokenHash: string) {
  return db.authSession.findUnique({
    where: { refreshTokenHash },
    select: {
      id: true,
      userId: true,
      familyId: true,
      expiresAt: true,
      revokedAt: true,
      revokeReason: true,
      user: { select: { isActive: true } },
    },
  });
}

/** Marks a row as rotated. False if it was revoked concurrently. */
export async function markRotated(db: DbClient, sessionId: string, replacedById: string, actorId: string): Promise<boolean> {
  const { count } = await db.authSession.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: 'rotated', replacedById, lastUsedAt: new Date(), updatedBy: actorId },
  });
  return count === 1;
}

export async function revokeFamily(db: DbClient, familyId: string, reason: SessionRevokeReason, actorId: string | null): Promise<number> {
  const { count } = await db.authSession.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason, updatedBy: actorId },
  });
  return count;
}

export async function revokeAllForUser(db: DbClient, userId: string, reason: SessionRevokeReason, actorId: string): Promise<number> {
  const { count } = await db.authSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: reason, updatedBy: actorId },
  });
  return count;
}

// ── Housekeeping ───────────────────────────────────────────────────────────────

export async function purgeAuthData(db: DbClient, otpOlderThan: Date, sessionsEndedBefore: Date) {
  const otps = await db.otpCode.deleteMany({ where: { createdAt: { lt: otpOlderThan } } });
  const sessions = await db.authSession.deleteMany({
    where: { OR: [{ revokedAt: { lt: sessionsEndedBefore } }, { expiresAt: { lt: sessionsEndedBefore } }] },
  });
  return { otps: otps.count, sessions: sessions.count };
}
