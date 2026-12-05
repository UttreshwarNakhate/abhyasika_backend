import type { LibraryStatus, Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { toSkipTake, type PaginationQuery } from '../../shared/http/pagination.js';
import { normalizeKey } from '../../shared/utils/format.js';
import type { LibraryReadinessFacts } from './library.rules.js';
import type { ListLibrariesQuery } from './library.schema.js';

const librarySummarySelect = {
  id: true,
  ownerId: true,
  name: true,
  city: true,
  area: true,
  status: true,
  isAcceptingBookings: true,
  submittedAt: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { businessName: true, status: true, user: { select: { name: true, phone: true } } } },
  _count: { select: { seats: true } },
} satisfies Prisma.LibrarySelect;

const libraryDetailSelect = {
  id: true,
  ownerId: true,
  name: true,
  description: true,
  address: true,
  city: true,
  area: true,
  pincode: true,
  latitude: true,
  longitude: true,
  openingTime: true,
  closingTime: true,
  closedWeekdays: true,
  facilities: true,
  rules: true,
  contactPhone: true,
  photos: true,
  status: true,
  isAcceptingBookings: true,
  rejectionReason: true,
  submittedAt: true,
  reviewedById: true,
  reviewedAt: true,
  upiVpa: true,
  upiPayeeName: true,
  paymentQrPath: true,
  acceptsOnlineQr: true,
  acceptsOnSite: true,
  createdAt: true,
  updatedAt: true,
  owner: { select: { businessName: true, status: true, user: { select: { name: true, phone: true } } } },
  prices: {
    select: { seatType: true, bookingType: true, paymentMode: true, pricePaise: true },
    orderBy: [{ seatType: 'asc' }, { bookingType: 'asc' }, { paymentMode: 'asc' }],
  },
} satisfies Prisma.LibrarySelect;

export type LibraryDetailRow = Prisma.LibraryGetPayload<{ select: typeof libraryDetailSelect }>;

export async function listLibraries(db: DbClient, filters: Omit<ListLibrariesQuery, 'page' | 'limit'>, page: PaginationQuery) {
  const where: Prisma.LibraryWhereInput = {
    ...(filters.status !== undefined && { status: filters.status }),
    ...(filters.city !== undefined && { cityKey: normalizeKey(filters.city) }),
    ...(filters.ownerId !== undefined && { ownerId: filters.ownerId }),
    ...(filters.q !== undefined && { name: { contains: filters.q, mode: 'insensitive' } }),
  };
  const [items, total] = await Promise.all([
    db.library.findMany({ where, select: librarySummarySelect, orderBy: { createdAt: 'asc' }, ...toSkipTake(page) }),
    db.library.count({ where }),
  ]);
  return { items, total };
}

export async function findLibraryDetail(db: DbClient, libraryId: string): Promise<LibraryDetailRow | null> {
  return db.library.findUnique({ where: { id: libraryId }, select: libraryDetailSelect });
}

export async function countSeatsByStatus(db: DbClient, libraryId: string) {
  const rows = await db.seat.groupBy({ by: ['status', 'seatType'], where: { libraryId }, _count: { _all: true } });
  return rows.map((r) => ({ status: r.status, seatType: r.seatType, count: r._count._all }));
}

export async function loadReadinessFacts(
  db: DbClient,
  libraryId: string,
): Promise<(LibraryReadinessFacts & { ownerStatus: string }) | null> {
  const library = await db.library.findUnique({
    where: { id: libraryId },
    select: {
      acceptsOnlineQr: true,
      acceptsOnSite: true,
      upiVpa: true,
      paymentQrPath: true,
      owner: { select: { status: true } },
      prices: { select: { seatType: true, bookingType: true, paymentMode: true } },
    },
  });
  if (library === null) return null;

  const seatTypes = await db.seat.findMany({
    where: { libraryId, status: 'active' },
    distinct: ['seatType'],
    select: { seatType: true },
  });

  const { owner, ...rest } = library;
  return { ...rest, ownerStatus: owner.status, activeSeatTypes: seatTypes.map((s) => s.seatType) };
}

/** Conditional status change. Returns false if the status is no longer one of `from`. */
export async function updateLibraryStatus(
  db: DbClient,
  libraryId: string,
  from: readonly LibraryStatus[],
  data: { status: LibraryStatus; rejectionReason: string | null; reviewedById: string },
): Promise<boolean> {
  const { count } = await db.library.updateMany({
    where: { id: libraryId, status: { in: [...from] } },
    data: { ...data, reviewedAt: new Date(), updatedBy: data.reviewedById },
  });
  return count === 1;
}
