import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { toSkipTake, type PaginationQuery } from '../../shared/http/pagination.js';
import { normalizeKey } from '../../shared/utils/format.js';

/**
 * Public catalogue reads. A library is public when it is approved AND its owner is approved;
 * search lists only those that are also accepting bookings. Selects are explicit allow-lists:
 * payment details (UPI ID, QR), owner identity and review data never leave through here.
 */

const publicWhere = { status: 'approved', owner: { status: 'approved' } } satisfies Prisma.LibraryWhereInput;

const publicLibrarySelect = {
  id: true,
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
  isAcceptingBookings: true,
  acceptsOnlineQr: true,
  acceptsOnSite: true,
  prices: {
    select: { seatType: true, bookingType: true, pricePaise: true, onSiteExtraPaise: true },
    orderBy: [{ seatType: 'asc' }, { bookingType: 'asc' }],
  },
} satisfies Prisma.LibrarySelect;

export type PublicLibraryRow = Prisma.LibraryGetPayload<{ select: typeof publicLibrarySelect }>;

export async function searchPublicLibraries(db: DbClient, filters: { city?: string; area?: string; q?: string }, page: PaginationQuery) {
  const where: Prisma.LibraryWhereInput = {
    ...publicWhere,
    isAcceptingBookings: true,
    ...(filters.city !== undefined && { cityKey: normalizeKey(filters.city) }),
    ...(filters.area !== undefined && { areaKey: normalizeKey(filters.area) }),
    ...(filters.q !== undefined && {
      OR: [{ name: { contains: filters.q, mode: 'insensitive' } }, { area: { contains: filters.q, mode: 'insensitive' } }],
    }),
  };
  const [items, total] = await Promise.all([
    db.library.findMany({
      where,
      select: {
        id: true,
        name: true,
        address: true,
        city: true,
        area: true,
        openingTime: true,
        closingTime: true,
        closedWeekdays: true,
        facilities: true,
        photos: true,
        acceptsOnlineQr: true,
        acceptsOnSite: true,
        prices: { select: { seatType: true, bookingType: true, pricePaise: true } },
        seats: { where: { status: 'active' }, select: { seatType: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...toSkipTake(page),
    }),
    db.library.count({ where }),
  ]);
  return { items, total };
}

export async function findPublicLibrary(db: DbClient, libraryId: string): Promise<PublicLibraryRow | null> {
  return db.library.findFirst({ where: { id: libraryId, ...publicWhere }, select: publicLibrarySelect });
}

export async function countActiveSeatsByType(db: DbClient, libraryId: string) {
  const rows = await db.seat.groupBy({ by: ['seatType'], where: { libraryId, status: 'active' }, _count: { _all: true }, orderBy: { seatType: 'asc' } });
  return rows.map((r) => ({ seatType: r.seatType, activeSeats: r._count._all }));
}

export interface CityAreaRow {
  city: string;
  cityKey: string;
  area: string | null;
  areaKey: string | null;
  libraryCount: bigint;
}

/** Searchable libraries grouped by city and area (display names: the alphabetically first spelling). */
export async function listPublicCityAreas(db: DbClient): Promise<CityAreaRow[]> {
  return db.$queryRaw<CityAreaRow[]>`
    SELECT min(l.city) AS "city", l.city_key AS "cityKey", min(l.area) AS "area", l.area_key AS "areaKey", count(*) AS "libraryCount"
    FROM libraries l
    JOIN owner_profiles o ON o.user_id = l.owner_id
    WHERE l.status = 'approved' AND l.is_accepting_bookings AND o.status = 'approved'
    GROUP BY l.city_key, l.area_key
    ORDER BY l.city_key, l.area_key NULLS FIRST`;
}

