import { prisma } from '../../db/prisma.js';
import { getViolatedConstraint, withTransaction } from '../../db/transaction.js';
import { AppError } from '../../shared/errors/app-error.js';
import { pageMeta } from '../../shared/http/pagination.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { recordAudit } from '../audit/audit.service.js';
import type { UpdateMeBody } from './user.account.schema.js';
import {
  deleteDeviceToken,
  emailTakenByOther,
  findAccount,
  findUserDetail,
  listUsers as listUserRows,
  revokeAllSessions,
  setUserActive,
  updateAccount,
  upsertDeviceToken,
  type UserSummaryRow,
} from './user.repository.js';
import type { ListUsersQuery } from './user.schema.js';

function toUserSummary(row: UserSummaryRow) {
  const { roles, ...rest } = row;
  return { ...rest, roles: roles.map((r) => r.roleCode) };
}

export async function listUsers(query: ListUsersQuery) {
  const { page, limit, ...filters } = query;
  const { items, total } = await listUserRows(prisma, filters, { page, limit });
  return { items: items.map(toUserSummary), meta: pageMeta({ page, limit }, total) };
}

export async function getUser(userId: string) {
  const row = await findUserDetail(prisma, userId);
  if (row === null) throw new AppError('NOT_FOUND', { message: 'User not found' });
  const { _count, ownerProfile, ...summary } = row;
  return { ...toUserSummary(summary), ownerProfile, bookingsCount: _count.bookings };
}

/** Deactivation blocks login immediately: every session is revoked in the same transaction. */
export async function deactivateUser(ctx: RequestContext, userId: string, reason: string) {
  if (userId === ctx.actor.userId) throw new AppError('SELF_ACTION_FORBIDDEN');

  await withTransaction(async (tx) => {
    if (!(await setUserActive(tx, userId, false, ctx.actor.userId))) {
      if ((await findUserDetail(tx, userId)) === null) throw new AppError('NOT_FOUND', { message: 'User not found' });
      throw new AppError('INVALID_STATUS_TRANSITION', { message: 'User is already deactivated' });
    }
    const revokedSessions = await revokeAllSessions(tx, userId, ctx.actor.userId);
    await recordAudit(tx, ctx, {
      action: 'user.deactivated',
      entityType: 'user',
      entityId: userId,
      before: { isActive: true },
      after: { isActive: false, revokedSessions },
      reason,
    });
  });
  return getUser(userId);
}

export async function activateUser(ctx: RequestContext, userId: string, reason: string) {
  await withTransaction(async (tx) => {
    if (!(await setUserActive(tx, userId, true, ctx.actor.userId))) {
      if ((await findUserDetail(tx, userId)) === null) throw new AppError('NOT_FOUND', { message: 'User not found' });
      throw new AppError('INVALID_STATUS_TRANSITION', { message: 'User is already active' });
    }
    await recordAudit(tx, ctx, {
      action: 'user.activated',
      entityType: 'user',
      entityId: userId,
      before: { isActive: false },
      after: { isActive: true },
      reason,
    });
  });
  return getUser(userId);
}

// ── Self-service (/me) ─────────────────────────────────────────────────────────

export async function getAccount(userId: string) {
  const row = await findAccount(prisma, userId);
  if (row === null) throw new AppError('NOT_FOUND', { message: 'User not found' });
  const { ownerProfile, ...summary } = row;
  return { ...toUserSummary(summary), profileComplete: row.name !== null, ownerProfile };
}

export async function updateMyAccount(userId: string, body: UpdateMeBody) {
  const data: { name?: string; email?: string | null } = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.email !== undefined) data.email = body.email;

  if (typeof data.email === 'string' && (await emailTakenByOther(prisma, data.email, userId))) {
    throw new AppError('EMAIL_IN_USE');
  }
  try {
    await updateAccount(prisma, userId, data);
  } catch (err) {
    // A concurrent update could still take the email between the check and the write.
    if (getViolatedConstraint(err)?.includes('email') === true) throw new AppError('EMAIL_IN_USE', { cause: err });
    throw err;
  }
  return getAccount(userId);
}

export async function registerDevice(userId: string, token: string, platform: 'android' | 'ios' | 'web'): Promise<void> {
  await upsertDeviceToken(prisma, userId, token, platform);
}

export async function unregisterDevice(userId: string, token: string): Promise<void> {
  await deleteDeviceToken(prisma, userId, token);
}
