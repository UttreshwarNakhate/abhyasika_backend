import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { toSkipTake, type PaginationQuery } from '../../shared/http/pagination.js';
import type { ListUsersQuery } from './user.schema.js';

const userSummarySelect = {
  id: true,
  phone: true,
  name: true,
  email: true,
  isActive: true,
  deactivatedAt: true,
  createdAt: true,
  updatedAt: true,
  roles: { select: { roleCode: true } },
} satisfies Prisma.UserSelect;

export type UserSummaryRow = Prisma.UserGetPayload<{ select: typeof userSummarySelect }>;

export async function listUsers(db: DbClient, filters: Omit<ListUsersQuery, 'page' | 'limit'>, page: PaginationQuery) {
  const where: Prisma.UserWhereInput = {
    ...(filters.role !== undefined && { roles: { some: { roleCode: filters.role } } }),
    ...(filters.isActive !== undefined && { isActive: filters.isActive }),
    ...(filters.q !== undefined && {
      OR: [
        { phone: { contains: filters.q } },
        { name: { contains: filters.q, mode: 'insensitive' } },
      ],
    }),
  };
  const [items, total] = await Promise.all([
    db.user.findMany({ where, select: userSummarySelect, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
    db.user.count({ where }),
  ]);
  return { items, total };
}

export async function findUserDetail(db: DbClient, userId: string) {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      ...userSummarySelect,
      ownerProfile: {
        select: {
          businessName: true,
          status: true,
          library: { select: { id: true, name: true, status: true } },
        },
      },
      _count: { select: { bookings: true } },
    },
  });
}

/** Conditional update: returns false if the user is missing or already in the target state. */
export async function setUserActive(db: DbClient, userId: string, active: boolean, actorId: string): Promise<boolean> {
  const { count } = await db.user.updateMany({
    where: { id: userId, isActive: !active },
    data: { isActive: active, deactivatedAt: active ? null : new Date(), updatedBy: actorId },
  });
  return count === 1;
}

export async function revokeAllSessions(db: DbClient, userId: string, actorId: string): Promise<number> {
  const { count } = await db.authSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokeReason: 'user_deactivated', updatedBy: actorId },
  });
  return count;
}

// ── Self-service (account) ─────────────────────────────────────────────────────

export async function findAccount(db: DbClient, userId: string) {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      ...userSummarySelect,
      ownerProfile: { select: { businessName: true, status: true, rejectionReason: true } },
    },
  });
}

export async function emailTakenByOther(db: DbClient, email: string, userId: string): Promise<boolean> {
  return (await db.user.findFirst({ where: { email, NOT: { id: userId } }, select: { id: true } })) !== null;
}

export async function updateAccount(db: DbClient, userId: string, data: { name?: string; email?: string | null }): Promise<void> {
  await db.user.update({ where: { id: userId }, data: { ...data, updatedBy: userId } });
}

/** A token moves to the latest user who registers it (device changed hands / re-login). */
export async function upsertDeviceToken(db: DbClient, userId: string, token: string, platform: 'android' | 'ios' | 'web'): Promise<void> {
  await db.deviceToken.upsert({
    where: { token },
    create: { token, userId, platform, createdBy: userId, updatedBy: userId },
    update: { userId, platform, lastSeenAt: new Date(), updatedBy: userId },
  });
}

export async function deleteDeviceToken(db: DbClient, userId: string, token: string): Promise<void> {
  await db.deviceToken.deleteMany({ where: { token, userId } });
}
