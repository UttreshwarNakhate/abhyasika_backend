import type { OwnerStatus, Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { toSkipTake, type PaginationQuery } from '../../shared/http/pagination.js';
import type { ListOwnersQuery } from './owner.schema.js';

const ownerSelect = {
  userId: true,
  businessName: true,
  status: true,
  rejectionReason: true,
  reviewedById: true,
  reviewedAt: true,
  commissionBpOverride: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { phone: true, name: true, email: true, isActive: true } },
  library: { select: { id: true, name: true, city: true, area: true, status: true } },
} satisfies Prisma.OwnerProfileSelect;

export type OwnerRow = Prisma.OwnerProfileGetPayload<{ select: typeof ownerSelect }>;

export async function listOwners(db: DbClient, filters: Omit<ListOwnersQuery, 'page' | 'limit'>, page: PaginationQuery) {
  const where: Prisma.OwnerProfileWhereInput = {
    ...(filters.status !== undefined && { status: filters.status }),
    ...(filters.q !== undefined && {
      OR: [
        { businessName: { contains: filters.q, mode: 'insensitive' } },
        { user: { name: { contains: filters.q, mode: 'insensitive' } } },
        { user: { phone: { contains: filters.q } } },
      ],
    }),
  };
  const [items, total] = await Promise.all([
    // Oldest pending first is the natural review queue.
    db.ownerProfile.findMany({ where, select: ownerSelect, orderBy: { createdAt: 'asc' }, ...toSkipTake(page) }),
    db.ownerProfile.count({ where }),
  ]);
  return { items, total };
}

export async function findOwner(db: DbClient, ownerId: string): Promise<OwnerRow | null> {
  return db.ownerProfile.findUnique({ where: { userId: ownerId }, select: ownerSelect });
}

/** Conditional status change. Returns false if the status is no longer one of `from`. */
export async function updateOwnerStatus(
  db: DbClient,
  ownerId: string,
  from: readonly OwnerStatus[],
  data: { status: OwnerStatus; rejectionReason: string | null; reviewedById: string },
): Promise<boolean> {
  const { count } = await db.ownerProfile.updateMany({
    where: { userId: ownerId, status: { in: [...from] } },
    data: { ...data, reviewedAt: new Date(), updatedBy: data.reviewedById },
  });
  return count === 1;
}

// ── Vendor surface (the owner's own profile) ───────────────────────────────────

const ownProfileSelect = {
  userId: true,
  businessName: true,
  status: true,
  rejectionReason: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
  library: { select: { id: true, name: true, status: true, isAcceptingBookings: true } },
} satisfies Prisma.OwnerProfileSelect;

export type OwnProfileRow = Prisma.OwnerProfileGetPayload<{ select: typeof ownProfileSelect }>;

export async function findOwnProfile(db: DbClient, userId: string): Promise<OwnProfileRow | null> {
  return db.ownerProfile.findUnique({ where: { userId }, select: ownProfileSelect });
}

/** Locks the caller's owner profile row (serialises registration / re-application per user). */
export async function lockOwnProfile(db: DbClient, userId: string): Promise<{ status: OwnerStatus } | null> {
  const rows = await db.$queryRaw<{ status: OwnerStatus }[]>`
    SELECT status FROM owner_profiles WHERE user_id = ${userId}::uuid FOR UPDATE`;
  return rows[0] ?? null;
}

/** New owner: pending profile + owner role (the role may already exist, e.g. after a data fix). */
export async function insertOwnerProfile(db: DbClient, userId: string, businessName: string): Promise<void> {
  await db.ownerProfile.create({ data: { userId, businessName, status: 'pending', createdBy: userId, updatedBy: userId } });
  await db.userRole.createMany({ data: [{ userId, roleCode: 'owner', createdBy: userId }], skipDuplicates: true });
}

/** A rejected owner applies again: back to pending, previous review cleared (kept in audit_logs). */
export async function reapplyOwnerProfile(db: DbClient, userId: string, businessName: string): Promise<boolean> {
  const { count } = await db.ownerProfile.updateMany({
    where: { userId, status: 'rejected' },
    data: { businessName, status: 'pending', rejectionReason: null, reviewedById: null, reviewedAt: null, updatedBy: userId },
  });
  return count === 1;
}

export async function updateBusinessName(db: DbClient, userId: string, businessName: string): Promise<void> {
  await db.ownerProfile.update({ where: { userId }, data: { businessName, updatedBy: userId } });
}
