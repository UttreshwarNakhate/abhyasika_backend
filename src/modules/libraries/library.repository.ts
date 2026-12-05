import type { BookingType, LibraryStatus, OwnerStatus, Prisma } from '../../generated/prisma/client.js';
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
    select: { seatType: true, bookingType: true, pricePaise: true, onSiteExtraPaise: true },
    orderBy: [{ seatType: 'asc' }, { bookingType: 'asc' }],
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
      prices: { select: { seatType: true, bookingType: true } },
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

// ── Owner (vendor) surface ─────────────────────────────────────────────────────

export async function listOwnLibraries(db: DbClient, ownerId: string) {
  return db.library.findMany({
    where: { ownerId },
    select: {
      id: true,
      name: true,
      city: true,
      area: true,
      status: true,
      isAcceptingBookings: true,
      rejectionReason: true,
      submittedAt: true,
      reviewedAt: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: { createdAt: 'asc' },
  });
}

export interface OwnedLibraryLock {
  status: LibraryStatus;
  isAcceptingBookings: boolean;
  ownerStatus: OwnerStatus;
}

/**
 * Loads and row-locks a library only if it belongs to `ownerId`. Every owner write starts here,
 * so ownership is checked and concurrent owner/admin changes to the same library are serialised.
 * null = missing or someone else's (callers answer 404 either way: no existence leak).
 */
export async function lockOwnedLibrary(db: DbClient, ownerId: string, libraryId: string): Promise<OwnedLibraryLock | null> {
  const rows = await db.$queryRaw<OwnedLibraryLock[]>`
    SELECT l.status::text AS "status", l.is_accepting_bookings AS "isAcceptingBookings", o.status::text AS "ownerStatus"
    FROM libraries l
    JOIN owner_profiles o ON o.user_id = l.owner_id
    WHERE l.id = ${libraryId}::uuid AND l.owner_id = ${ownerId}::uuid
    FOR UPDATE OF l`;
  return rows[0] ?? null;
}

/** Lightweight ownership check for reads. */
export async function findOwnedLibrary(db: DbClient, ownerId: string, libraryId: string) {
  return db.library.findFirst({
    where: { id: libraryId, ownerId },
    select: {
      id: true,
      status: true,
      acceptsOnlineQr: true,
      acceptsOnSite: true,
      upiVpa: true,
      upiPayeeName: true,
      paymentQrPath: true,
      updatedAt: true,
    },
  });
}

export async function insertLibrary(db: DbClient, data: Prisma.LibraryUncheckedCreateInput): Promise<{ id: string }> {
  return db.library.create({ data, select: { id: true } });
}

export async function updateLibrary(db: DbClient, libraryId: string, data: Prisma.LibraryUncheckedUpdateInput): Promise<void> {
  await db.library.update({ where: { id: libraryId }, data });
}

/** Conditional submit for review. Returns false if the status is no longer one of `from`. */
export async function markLibrarySubmitted(db: DbClient, libraryId: string, from: readonly LibraryStatus[], actorId: string): Promise<boolean> {
  const { count } = await db.library.updateMany({
    where: { id: libraryId, status: { in: [...from] } },
    data: { status: 'pending', submittedAt: new Date(), rejectionReason: null, updatedBy: actorId },
  });
  return count === 1;
}

// ── Prices ─────────────────────────────────────────────────────────────────────

const priceSelect = { seatType: true, bookingType: true, pricePaise: true, onSiteExtraPaise: true, updatedAt: true } as const;

export async function listPrices(db: DbClient, libraryId: string) {
  return db.libraryPrice.findMany({ where: { libraryId }, select: priceSelect, orderBy: [{ seatType: 'asc' }, { bookingType: 'asc' }] });
}

export async function findPrice(db: DbClient, libraryId: string, seatType: string, bookingType: BookingType) {
  return db.libraryPrice.findUnique({
    where: { libraryId_seatType_bookingType: { libraryId, seatType, bookingType } },
    select: priceSelect,
  });
}

export interface PriceRowInput {
  seatType: string;
  bookingType: BookingType;
  pricePaise: bigint;
  onSiteExtraPaise: bigint;
}

/** Makes the stored matrix equal `rows`: removes missing rows, upserts the rest. Call inside a transaction. */
export async function replacePriceRows(db: DbClient, libraryId: string, rows: readonly PriceRowInput[], actorId: string): Promise<void> {
  await db.libraryPrice.deleteMany({
    where: { libraryId, NOT: { OR: rows.map((r) => ({ seatType: r.seatType, bookingType: r.bookingType })) } },
  });
  for (const r of rows) {
    await db.libraryPrice.upsert({
      where: { libraryId_seatType_bookingType: { libraryId, seatType: r.seatType, bookingType: r.bookingType } },
      create: { libraryId, ...r, createdBy: actorId, updatedBy: actorId },
      update: { pricePaise: r.pricePaise, onSiteExtraPaise: r.onSiteExtraPaise, updatedBy: actorId },
    });
  }
}
