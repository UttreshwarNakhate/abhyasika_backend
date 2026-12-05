import { randomUUID } from 'node:crypto';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { prisma } from '../../db/prisma.js';
import { withTransaction } from '../../db/transaction.js';
import { signAccessToken } from '../../shared/auth/access-token.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { maskPhone } from '../../shared/validators/phone.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { generateOtp, generateRefreshToken, hashOtp, hashRefreshToken, otpMatches } from './auth.crypto.js';
import {
  advisoryLock,
  consumeOtp,
  createStudentUser,
  findLatestOtp,
  findLatestUnconsumedOtp,
  findSessionByTokenHash,
  findUserByPhone,
  incrementOtpAttempts,
  insertOtp,
  insertSession,
  markRotated,
  oldestOtpSince,
  revokeAllForUser,
  revokeFamily,
} from './auth.repository.js';
import type { OtpSender } from './otp-sender.js';

export interface AuthDependencies {
  otpSender: OtpSender;
  /** Injectable clock (tests advance time instead of rewriting rows). Defaults to the system clock. */
  now?: () => Date;
}

const nowMs = (deps: AuthDependencies): number => (deps.now?.() ?? new Date()).getTime();

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

const HOUR_MS = 3_600_000;

// ── OTP request ────────────────────────────────────────────────────────────────

/**
 * Sends a login OTP. The response is identical whether or not an account exists (no user
 * enumeration). Limits are stored in PostgreSQL, so they survive restarts and multiple instances:
 * per-phone cooldown, per-phone hourly cap, per-IP hourly cap.
 */
export async function requestOtp(deps: AuthDependencies, phone: string, client: ClientInfo) {
  const code = generateOtp();

  const otpId = await withTransaction(async (tx) => {
    await advisoryLock(tx, `otp:${phone}`); // concurrent requests for one phone cannot both pass the cooldown
    const now = nowMs(deps);

    const latest = await findLatestOtp(tx, phone);
    const cooldownMs = env.OTP_RESEND_COOLDOWN_SECONDS * 1000;
    if (latest !== null && now - latest.createdAt.getTime() < cooldownMs) {
      throw new AppError('OTP_RATE_LIMITED', { retryAfterSeconds: (latest.createdAt.getTime() + cooldownMs - now) / 1000 });
    }

    const hourAgo = new Date(now - HOUR_MS);
    const perPhone = await oldestOtpSince(tx, { phone }, hourAgo);
    if (perPhone.count >= env.OTP_MAX_PER_PHONE_PER_HOUR && perPhone.oldest !== null) {
      throw new AppError('OTP_RATE_LIMITED', { retryAfterSeconds: (perPhone.oldest.getTime() + HOUR_MS - now) / 1000 });
    }
    if (client.ip !== null) {
      const perIp = await oldestOtpSince(tx, { requestIp: client.ip }, hourAgo);
      if (perIp.count >= env.OTP_MAX_PER_IP_PER_HOUR && perIp.oldest !== null) {
        throw new AppError('OTP_RATE_LIMITED', { retryAfterSeconds: (perIp.oldest.getTime() + HOUR_MS - now) / 1000 });
      }
    }

    const otp = await insertOtp(tx, {
      phone,
      codeHash: hashOtp(phone, code),
      expiresAt: new Date(now + env.OTP_TTL_SECONDS * 1000),
      maxAttempts: env.OTP_MAX_ATTEMPTS,
      requestIp: client.ip,
    });
    return otp.id;
  });

  // Network call strictly after commit: never hold a transaction open across a provider call.
  try {
    await deps.otpSender.send(phone, code);
  } catch (err) {
    logger.error({ err, phone: maskPhone(phone), otpId }, 'OTP delivery failed');
    throw new AppError('OTP_DELIVERY_FAILED', { cause: err });
  }

  return { expiresInSeconds: env.OTP_TTL_SECONDS, retryAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS };
}

// ── OTP verify → login ─────────────────────────────────────────────────────────

type AuthUser = NonNullable<Awaited<ReturnType<typeof findUserByPhone>>>;

function toAuthUser(user: AuthUser) {
  return {
    id: user.id,
    phone: user.phone,
    name: user.name,
    email: user.email,
    roles: user.roles.map((r) => r.roleCode),
    /** Clients should ask for a name before continuing when false. */
    profileComplete: user.name !== null,
  };
}

async function issueTokens(userId: string, loginId: string, refreshToken: string, refreshExpiresAt: Date) {
  return {
    tokenType: 'Bearer' as const,
    accessToken: await signAccessToken({ userId, sessionId: loginId }),
    accessTokenExpiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshToken,
    refreshTokenExpiresAt: refreshExpiresAt,
  };
}

function refreshExpiry(deps: AuthDependencies): Date {
  return new Date(nowMs(deps) + env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
}

type VerifyOutcome =
  | { kind: 'expired' }
  | { kind: 'exhausted' }
  | { kind: 'invalid'; attemptsRemaining: number }
  | { kind: 'disabled' }
  | { kind: 'ok'; user: AuthUser; isNewUser: boolean; loginId: string; refreshToken: string; expiresAt: Date };

/**
 * Verifies the latest OTP for the phone and starts a new login. The transaction always commits
 * (failed attempts must be persisted) and errors are raised afterwards.
 */
export async function verifyOtp(deps: AuthDependencies, phone: string, code: string, client: ClientInfo) {
  const outcome = await withTransaction(async (tx): Promise<VerifyOutcome> => {
    await advisoryLock(tx, `otp:${phone}`); // two parallel verifications cannot both consume one OTP

    const otp = await findLatestUnconsumedOtp(tx, phone);
    if (otp === null || otp.expiresAt.getTime() <= nowMs(deps)) return { kind: 'expired' };
    if (otp.attempts >= otp.maxAttempts) return { kind: 'exhausted' };

    if (!otpMatches(otp.codeHash, phone, code)) {
      await incrementOtpAttempts(tx, otp.id);
      return { kind: 'invalid', attemptsRemaining: otp.maxAttempts - otp.attempts - 1 };
    }
    await consumeOtp(tx, otp.id);

    let user = await findUserByPhone(tx, phone);
    const isNewUser = user === null;
    user ??= await createStudentUser(tx, phone);
    if (!user.isActive) return { kind: 'disabled' };

    const refreshToken = generateRefreshToken();
    const session = await insertSession(tx, {
      userId: user.id,
      familyId: randomUUID(),
      refreshTokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshExpiry(deps),
      userAgent: client.userAgent,
      ip: client.ip,
    });
    return { kind: 'ok', user, isNewUser, loginId: session.familyId, refreshToken, expiresAt: session.expiresAt };
  });

  switch (outcome.kind) {
    case 'expired':
      throw new AppError('OTP_EXPIRED');
    case 'exhausted':
      throw new AppError('OTP_ATTEMPTS_EXCEEDED');
    case 'invalid':
      throw new AppError('OTP_INVALID', { details: { attemptsRemaining: outcome.attemptsRemaining } });
    case 'disabled':
      throw new AppError('ACCOUNT_DISABLED');
    case 'ok':
      return {
        ...(await issueTokens(outcome.user.id, outcome.loginId, outcome.refreshToken, outcome.expiresAt)),
        user: toAuthUser(outcome.user),
        isNewUser: outcome.isNewUser,
      };
  }
}

// ── Refresh (rotation + reuse detection) ───────────────────────────────────────

type RefreshOutcome =
  | { kind: 'invalid' }
  | { kind: 'reuse' }
  | { kind: 'ok'; userId: string; loginId: string; refreshToken: string; expiresAt: Date };

/**
 * Exchanges a refresh token for a new pair. Every refresh token is single-use: presenting one
 * that was already rotated means it was copied, so the whole login is revoked (OWASP refresh
 * token reuse detection). Clients must therefore never refresh twice in parallel.
 */
export async function refreshSession(deps: AuthDependencies, presentedToken: string, client: ClientInfo) {
  const tokenHash = hashRefreshToken(presentedToken);

  const outcome = await withTransaction(async (tx): Promise<RefreshOutcome> => {
    const first = await findSessionByTokenHash(tx, tokenHash);
    if (first === null) return { kind: 'invalid' };

    await advisoryLock(tx, `login:${first.familyId}`);
    const row = await findSessionByTokenHash(tx, tokenHash); // re-read under the lock
    if (row === null) return { kind: 'invalid' };

    if (row.revokedAt !== null) {
      if (row.revokeReason !== 'rotated') return { kind: 'invalid' };
      const revoked = await revokeFamily(tx, row.familyId, 'reuse_detected', null);
      await insertAuditLog(tx, {
        createdBy: null,
        actorRole: 'system',
        action: 'session.reuse_detected',
        entityType: 'user',
        entityId: row.userId,
        after: { loginId: row.familyId, revokedSessions: revoked },
        reason: 'A rotated refresh token was presented again',
        requestId: null,
        ip: client.ip,
      });
      return { kind: 'reuse' };
    }
    if (row.expiresAt.getTime() <= nowMs(deps) || !row.user.isActive) return { kind: 'invalid' };

    const refreshToken = generateRefreshToken();
    const next = await insertSession(tx, {
      userId: row.userId,
      familyId: row.familyId,
      refreshTokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshExpiry(deps),
      userAgent: client.userAgent,
      ip: client.ip,
    });
    if (!(await markRotated(tx, row.id, next.id, row.userId))) throw new AppError('SESSION_INVALID');
    return { kind: 'ok', userId: row.userId, loginId: row.familyId, refreshToken, expiresAt: next.expiresAt };
  });

  if (outcome.kind === 'invalid') throw new AppError('SESSION_INVALID');
  if (outcome.kind === 'reuse') {
    logger.warn({ ip: client.ip }, 'Refresh token reuse detected; login revoked');
    throw new AppError('SESSION_REVOKED');
  }
  return issueTokens(outcome.userId, outcome.loginId, outcome.refreshToken, outcome.expiresAt);
}

// ── Logout ─────────────────────────────────────────────────────────────────────

/** Ends the current login (all its refresh tokens); its access tokens stop working immediately. */
export async function logout(ctx: RequestContext): Promise<void> {
  await revokeFamily(prisma, ctx.actor.sessionId, 'logout', ctx.actor.userId);
}

/** Ends every login of the user on every device. */
export async function logoutAll(ctx: RequestContext): Promise<number> {
  return revokeAllForUser(prisma, ctx.actor.userId, 'logout_all', ctx.actor.userId);
}
