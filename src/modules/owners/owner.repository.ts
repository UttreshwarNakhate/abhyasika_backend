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
