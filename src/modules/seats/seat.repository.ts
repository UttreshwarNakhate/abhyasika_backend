import type { Prisma, SeatStatus } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { parseDateOnly } from '../../shared/utils/format.js';

/**
 * Seats, seat blocks and the availability query. Date arguments are YYYY-MM-DD strings (local
 * calendar dates); ranges are inclusive, matching daterange(start, end, '[]') in the EXCLUDE
 * constraints.
 */

export const seatSelect = {
  id: true,
  label: true,
  rowNo: true,
  colNo: true,
  seatType: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SeatSelect;

export const blockSelect = {
  id: true,
  seatId: true,
  startDate: true,
  endDate: true,
  reason: true,
  createdAt: true,
  createdBy: true,
  removedAt: true,
  removedById: true,
} satisfies Prisma.SeatBlockSelect;

export type SeatRow = Prisma.SeatGetPayload<{ select: typeof seatSelect }>;
export type BlockRow = Prisma.SeatBlockGetPayload<{ select: typeof blockSelect }>;

/** Seats in grid order, each with its blocks that end on or after `fromDate`. */
export async function listSeatsWithBlocks(db: DbClient, libraryId: string, fromDate: string) {
  return db.seat.findMany({
    where: { libraryId },
    select: {
      ...seatSelect,
      blocks: {
        where: { removedAt: null, endDate: { gte: parseDateOnly(fromDate) } },
        select: blockSelect,
        orderBy: { startDate: 'asc' },
      },
    },
    orderBy: [{ rowNo: 'asc' }, { colNo: 'asc' }],
  });
}

export async function findSeat(db: DbClient, libraryId: string, seatId: string): Promise<SeatRow | null> {
  return db.seat.findFirst({ where: { id: seatId, libraryId }, select: seatSelect });
}

export interface SeatLock {
  id: string;
  status: SeatStatus;
  seatType: string;
}

/**
 * Row-locks one seat of the library (FOR UPDATE). This conflicts with the FOR KEY SHARE lock
 * that a booking insert takes through its seat FK, so a block or seat-type change and a new
 * booking on the same seat are serialised: whichever commits second sees the other.
 */
export async function lockSeat(db: DbClient, libraryId: string, seatId: string): Promise<SeatLock | null> {
  const rows = await db.$queryRaw<SeatLock[]>`
    SELECT id, status::text AS "status", seat_type AS "seatType"
    FROM seats
    WHERE id = ${seatId}::uuid AND library_id = ${libraryId}::uuid
    FOR UPDATE`;
  return rows[0] ?? null;
}

export async function countSeats(db: DbClient, libraryId: string): Promise<number> {
  return db.seat.count({ where: { libraryId } });
}

export async function maxRowNo(db: DbClient, libraryId: string): Promise<number> {
  const { _max } = await db.seat.aggregate({ where: { libraryId }, _max: { rowNo: true } });
  return _max.rowNo ?? 0;
}

/** Existing seats that would clash with the given labels or positions (excluding `exceptSeatId`). */
export async function findSeatClashes(
  db: DbClient,
  libraryId: string,
  seats: readonly { label: string; rowNo: number; colNo: number }[],
  exceptSeatId?: string,
) {
  if (seats.length === 0) return [];
  return db.seat.findMany({
    where: {
      libraryId,
      ...(exceptSeatId !== undefined && { id: { not: exceptSeatId } }),
      OR: [{ label: { in: seats.map((s) => s.label) } }, ...seats.map((s) => ({ rowNo: s.rowNo, colNo: s.colNo }))],
    },
    select: { id: true, label: true, rowNo: true, colNo: true },
    take: 20,
  });
}

export async function insertSeats(db: DbClient, data: Prisma.SeatCreateManyInput[]): Promise<void> {
  await db.seat.createMany({ data });
}

export async function insertSeat(db: DbClient, data: Prisma.SeatUncheckedCreateInput): Promise<SeatRow> {
  return db.seat.create({ data, select: seatSelect });
}

export async function updateSeat(db: DbClient, seatId: string, data: Prisma.SeatUncheckedUpdateInput): Promise<SeatRow> {
  return db.seat.update({ where: { id: seatId }, data, select: seatSelect });
}

export async function hasPriceForSeatType(db: DbClient, libraryId: string, seatType: string): Promise<boolean> {
  return (await db.libraryPrice.count({ where: { libraryId, seatType } })) > 0;
}

/**
 * Bookings that hold the seat on or after `fromDate` (and, optionally, up to `toDate`):
 * submitted/confirmed bookings and unexpired holds. Expired-but-unswept holds no longer hold
 * the seat (lazy expiry).
 */
export async function countLiveBookings(db: DbClient, seatId: string, fromDate: string, toDate?: string): Promise<number> {
  const rows = await db.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS "count"
    FROM bookings b
    WHERE b.seat_id = ${seatId}::uuid
      AND b.status IN ('pending_payment', 'payment_submitted', 'confirmed')
      AND (b.status <> 'pending_payment' OR b.hold_expires_at > now())
      AND b.end_date >= ${fromDate}::date
      AND (${toDate ?? null}::date IS NULL OR b.start_date <= ${toDate ?? null}::date)`;
  return Number(rows[0]?.count ?? 0n);
}

// ── Blocks ────────────────────────────────────────────────────────────────────

export async function listBlocks(db: DbClient, seatId: string, scope: 'upcoming' | 'all', today: string): Promise<BlockRow[]> {
  return db.seatBlock.findMany({
    where: { seatId, ...(scope === 'upcoming' && { removedAt: null, endDate: { gte: parseDateOnly(today) } }) },
    select: blockSelect,
    orderBy: [{ startDate: 'asc' }, { createdAt: 'asc' }],
  });
}

export async function findOverlappingBlock(db: DbClient, seatId: string, startDate: string, endDate: string): Promise<BlockRow | null> {
  return db.seatBlock.findFirst({
    where: { seatId, removedAt: null, startDate: { lte: parseDateOnly(endDate) }, endDate: { gte: parseDateOnly(startDate) } },
    select: blockSelect,
  });
}

export async function insertBlock(
  db: DbClient,
  data: { seatId: string; startDate: string; endDate: string; reason: string | null; actorId: string },
): Promise<BlockRow> {
  return db.seatBlock.create({
    data: {
      seatId: data.seatId,
      startDate: parseDateOnly(data.startDate),
      endDate: parseDateOnly(data.endDate),
      reason: data.reason,
      createdBy: data.actorId,
      updatedBy: data.actorId,
    },
    select: blockSelect,
  });
}

export async function findActiveBlock(db: DbClient, seatId: string, blockId: string): Promise<BlockRow | null> {
  return db.seatBlock.findFirst({ where: { id: blockId, seatId, removedAt: null }, select: blockSelect });
}

/** Soft delete. Returns false if the block was removed concurrently. */
export async function markBlockRemoved(db: DbClient, blockId: string, actorId: string, removedAt: Date): Promise<boolean> {
  const { count } = await db.seatBlock.updateMany({
    where: { id: blockId, removedAt: null },
    data: { removedAt, removedById: actorId, updatedBy: actorId },
  });
  return count === 1;
}

// ── Availability ──────────────────────────────────────────────────────────────

export interface SeatAvailabilityRow {
  id: string;
  label: string;
  rowNo: number;
  colNo: number;
  seatType: string;
  /** Not blocked and not held by a live booking anywhere in the period. */
  free: boolean;
}

/**
 * Active seats of a library with whether each is free for the whole inclusive period. One
 * statement; both NOT EXISTS probes use the GiST indexes behind the no-overlap EXCLUDE
 * constraints. Advisory only: the booking insert (EXCLUDE constraint) is authoritative.
 */
export async function findSeatAvailability(
  db: DbClient,
  libraryId: string,
  startDate: string,
  endDate: string,
  seatType: string | null,
): Promise<SeatAvailabilityRow[]> {
  return db.$queryRaw<SeatAvailabilityRow[]>`
    SELECT s.id, s.label, s.row_no AS "rowNo", s.col_no AS "colNo", s.seat_type AS "seatType",
      NOT EXISTS (
        SELECT 1 FROM seat_blocks sb
        WHERE sb.seat_id = s.id
          AND sb.removed_at IS NULL
          AND daterange(sb.start_date, sb.end_date, '[]') && daterange(${startDate}::date, ${endDate}::date, '[]')
      )
      AND NOT EXISTS (
        SELECT 1 FROM bookings b
        WHERE b.seat_id = s.id
          AND b.status IN ('pending_payment', 'payment_submitted', 'confirmed')
          AND (b.status <> 'pending_payment' OR b.hold_expires_at > now())
          AND daterange(b.start_date, b.end_date, '[]') && daterange(${startDate}::date, ${endDate}::date, '[]')
      ) AS "free"
    FROM seats s
    WHERE s.library_id = ${libraryId}::uuid
      AND s.status = 'active'
      AND (${seatType}::text IS NULL OR s.seat_type = ${seatType}::text)
    ORDER BY s.row_no, s.col_no`;
}
