import { prisma } from '../../db/prisma.js';
import { getViolatedConstraint, withTransaction, type DbClient } from '../../db/transaction.js';
import { todayLocal } from '../../shared/dates.js';
import { AppError } from '../../shared/errors/app-error.js';
import { getDriverAdapterCause } from '../../shared/errors/translate-error.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { toDateOnly } from '../../shared/utils/format.js';
import { recordAudit } from '../audit/audit.service.js';
import { lockForOwnerWrite } from '../libraries/library.owner.service.js';
import { findOwnedLibrary, type OwnedLibraryLock } from '../libraries/library.repository.js';
import {
  countLiveBookings,
  countSeats,
  findActiveBlock,
  findOverlappingBlock,
  findSeat,
  findSeatClashes,
  hasPriceForSeatType,
  insertBlock,
  insertSeat,
  insertSeats,
  listBlocks,
  listSeatsWithBlocks,
  lockSeat,
  markBlockRemoved,
  maxRowNo,
  updateSeat,
  type BlockRow,
  type SeatRow,
} from './seat.repository.js';
import { buildGrid, MAX_SEATS_PER_LIBRARY } from './seat.rules.js';
import type { CreateBlockBody, CreateGridBody, CreateSeatBody, ListBlocksQuery, UpdateSeatBody } from './seat.schema.js';

/**
 * Owner seat management and seat blocks. Every write first locks the library row
 * (`lockForOwnerWrite`: ownership → 404, suspensions), which serialises all seat changes of one
 * library, so the label/position pre-checks below cannot race. Writes that depend on bookings
 * also lock the seat row (see `lockSeat`).
 *
 * Decisions: [PCC B19] deactivating a seat keeps its existing bookings (they are honoured);
 * [PCC B18] a block may not overlap a live booking; seats are never deleted (history).
 */

const seatNotFound = () => new AppError('NOT_FOUND', { message: 'Seat not found' });
const libraryNotFound = () => new AppError('NOT_FOUND', { message: 'Library not found' });

export function toBlockDto(b: BlockRow) {
  return {
    id: b.id,
    seatId: b.seatId,
    startDate: toDateOnly(b.startDate),
    endDate: toDateOnly(b.endDate),
    reason: b.reason,
    createdAt: b.createdAt,
    removedAt: b.removedAt,
  };
}

async function assertOwnedForRead(ownerId: string, libraryId: string) {
  if ((await findOwnedLibrary(prisma, ownerId, libraryId)) === null) throw libraryNotFound();
}

/** A live library must be able to price every active seat (same rule as the price matrix). */
async function assertSeatTypePriced(tx: DbClient, lock: OwnedLibraryLock, libraryId: string, seatType: string) {
  if (lock.status !== 'approved') return; // drafts may be set up in any order; approval checks readiness
  if (!(await hasPriceForSeatType(tx, libraryId, seatType))) {
    throw new AppError('LIBRARY_INCOMPLETE', {
      message: `Add a price for seat type '${seatType}' first: a live library must price every active seat`,
      details: [{ code: 'MISSING_PRICE', message: `No price for seat type '${seatType}'`, seatType }],
    });
  }
}

async function assertNoClashes(tx: DbClient, libraryId: string, seats: { label: string; rowNo: number; colNo: number }[], exceptSeatId?: string) {
  const clashes = await findSeatClashes(tx, libraryId, seats, exceptSeatId);
  if (clashes.length > 0) throw new AppError('SEAT_LAYOUT_CONFLICT', { details: { existing: clashes } });
}

async function assertCapacity(tx: DbClient, libraryId: string, adding: number) {
  const current = await countSeats(tx, libraryId);
  if (current + adding > MAX_SEATS_PER_LIBRARY) {
    throw new AppError('SEAT_LIMIT_REACHED', { details: { current, adding, max: MAX_SEATS_PER_LIBRARY } });
  }
}

// ── Seats ─────────────────────────────────────────────────────────────────────

/** The seat grid with each seat's current and upcoming blocks. */
export async function getMySeats(ownerId: string, libraryId: string, db: DbClient = prisma) {
  if ((await findOwnedLibrary(db, ownerId, libraryId)) === null) throw libraryNotFound();
  const seats = await listSeatsWithBlocks(db, libraryId, todayLocal());
  return {
    summary: {
      total: seats.length,
      active: seats.filter((s) => s.status === 'active').length,
      inactive: seats.filter((s) => s.status === 'inactive').length,
      rows: Math.max(0, ...seats.map((s) => s.rowNo)),
      cols: Math.max(0, ...seats.map((s) => s.colNo)),
    },
    seats: seats.map(({ blocks, ...seat }) => ({ ...seat, blocks: blocks.map(toBlockDto) })),
  };
}

/** Creates a rows × cols block of seats in one transaction (labels A1, A2, …, B1, …). */
export async function createSeatGrid(ctx: RequestContext, libraryId: string, body: CreateGridBody) {
  const actorId = ctx.actor.userId;
  await withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    const startRow = body.startRow ?? (await maxRowNo(tx, libraryId)) + 1;
    if (startRow + body.rows - 1 > 999) {
      throw new AppError('VALIDATION_FAILED', { details: [{ location: 'body', path: 'rows', message: 'rows would go past row 999' }] });
    }
    const grid = buildGrid(body.rows, body.cols, startRow, body.labelPrefix);

    await assertCapacity(tx, libraryId, grid.length);
    await assertNoClashes(tx, libraryId, grid);
    await assertSeatTypePriced(tx, lock, libraryId, body.seatType);

    await insertSeats(
      tx,
      grid.map((s) => ({ ...s, libraryId, seatType: body.seatType, createdBy: actorId, updatedBy: actorId })),
    );
    await recordAudit(tx, ctx, {
      action: 'seat.grid_created',
      entityType: 'library',
      entityId: libraryId,
      after: { ...body, startRow, count: grid.length, firstLabel: grid[0]?.label, lastLabel: grid.at(-1)?.label },
    });
  });
  return getMySeats(actorId, libraryId);
}

export async function createSeat(ctx: RequestContext, libraryId: string, body: CreateSeatBody): Promise<SeatRow> {
  const actorId = ctx.actor.userId;
  return withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    await assertCapacity(tx, libraryId, 1);
    await assertNoClashes(tx, libraryId, [body]);
    await assertSeatTypePriced(tx, lock, libraryId, body.seatType);

    const seat = await insertSeat(tx, { ...body, libraryId, createdBy: actorId, updatedBy: actorId });
    await recordAudit(tx, ctx, { action: 'seat.created', entityType: 'seat', entityId: seat.id, after: { libraryId, ...body } });
    return seat;
  });
}

/** Label, position and seat type. Changing the type of a seat with live bookings is refused. */
export async function updateMySeat(ctx: RequestContext, libraryId: string, seatId: string, body: UpdateSeatBody): Promise<SeatRow> {
  const actorId = ctx.actor.userId;
  return withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    if ((await lockSeat(tx, libraryId, seatId)) === null) throw seatNotFound();
    const current = await findSeat(tx, libraryId, seatId);
    if (current === null) throw seatNotFound();

    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const key of ['label', 'rowNo', 'colNo', 'seatType'] as const) {
      const value = body[key];
      if (value !== undefined && value !== current[key]) {
        before[key] = current[key];
        after[key] = value;
      }
    }
    if (Object.keys(after).length === 0) return current;

    const next = { label: body.label ?? current.label, rowNo: body.rowNo ?? current.rowNo, colNo: body.colNo ?? current.colNo };
    if ('label' in after || 'rowNo' in after || 'colNo' in after) await assertNoClashes(tx, libraryId, [next], seatId);

    if (body.seatType !== undefined && 'seatType' in after) {
      const live = await countLiveBookings(tx, seatId, todayLocal());
      if (live > 0) {
        throw new AppError('SEAT_HAS_BOOKINGS', {
          message: 'The seat type cannot change while the seat has current or upcoming bookings',
          details: { liveBookings: live },
        });
      }
      if (current.status === 'active') await assertSeatTypePriced(tx, lock, libraryId, body.seatType);
    }

    const seat = await updateSeat(tx, seatId, { ...after, updatedBy: actorId });
    await recordAudit(tx, ctx, { action: 'seat.updated', entityType: 'seat', entityId: seatId, before, after });
    return seat;
  });
}

/**
 * Activates or deactivates a seat. Idempotent. [PCC B19] Deactivation stops new bookings only:
 * existing bookings are honoured, and their number is returned so the owner knows.
 */
export async function setSeatActive(ctx: RequestContext, libraryId: string, seatId: string, active: boolean) {
  const actorId = ctx.actor.userId;
  return withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    const seatLock = await lockSeat(tx, libraryId, seatId);
    if (seatLock === null) throw seatNotFound();
    const liveBookings = await countLiveBookings(tx, seatId, todayLocal());
    const target = active ? 'active' : 'inactive';

    if (seatLock.status !== target) {
      if (active) await assertSeatTypePriced(tx, lock, libraryId, seatLock.seatType);
      await updateSeat(tx, seatId, { status: target, updatedBy: actorId });
      await recordAudit(tx, ctx, {
        action: active ? 'seat.activated' : 'seat.deactivated',
        entityType: 'seat',
        entityId: seatId,
        before: { status: seatLock.status },
        after: { status: target, liveBookingsHonoured: liveBookings },
      });
    }
    const seat = await findSeat(tx, libraryId, seatId);
    if (seat === null) throw seatNotFound();
    return { ...seat, liveBookings };
  });
}

// ── Blocks ────────────────────────────────────────────────────────────────────

export async function listMySeatBlocks(ownerId: string, libraryId: string, seatId: string, query: ListBlocksQuery) {
  await assertOwnedForRead(ownerId, libraryId);
  if ((await findSeat(prisma, libraryId, seatId)) === null) throw seatNotFound();
  return (await listBlocks(prisma, seatId, query.scope, todayLocal())).map(toBlockDto);
}

function isBlockOverlapViolation(err: unknown): boolean {
  return getDriverAdapterCause(err)?.originalCode === '23P01' || getViolatedConstraint(err) === 'seat_blocks_no_overlap';
}

/**
 * Blocks a seat for an inclusive date range (maintenance, reserved, …). [PCC B18] Refused when a
 * live booking or another block overlaps; the owner must cancel/move the booking first.
 */
export async function blockSeat(ctx: RequestContext, libraryId: string, seatId: string, body: CreateBlockBody) {
  const today = todayLocal();
  if (body.startDate < today) {
    throw new AppError('DATE_OUT_OF_RANGE', { message: 'A block cannot start in the past', details: { field: 'startDate', earliest: today } });
  }

  try {
    return await withTransaction(async (tx) => {
      await lockForOwnerWrite(tx, ctx, libraryId);
      if ((await lockSeat(tx, libraryId, seatId)) === null) throw seatNotFound();

      const overlapping = await findOverlappingBlock(tx, seatId, body.startDate, body.endDate);
      if (overlapping !== null) throw new AppError('SEAT_ALREADY_BLOCKED', { details: { block: toBlockDto(overlapping) } });

      const live = await countLiveBookings(tx, seatId, body.startDate, body.endDate);
      if (live > 0) {
        throw new AppError('SEAT_HAS_BOOKINGS', { message: 'The seat is booked for some of these dates', details: { liveBookings: live } });
      }

      const block = await insertBlock(tx, { seatId, ...body, actorId: ctx.actor.userId });
      const dto = toBlockDto(block);
      await recordAudit(tx, ctx, { action: 'seat.blocked', entityType: 'seat', entityId: seatId, after: dto, reason: body.reason });
      return dto;
    });
  } catch (err) {
    if (isBlockOverlapViolation(err)) throw new AppError('SEAT_ALREADY_BLOCKED', { cause: err }); // backstop: EXCLUDE constraint
    throw err;
  }
}

/** Removes (soft-deletes) a block; the seat becomes bookable again for those dates. */
export async function unblockSeat(ctx: RequestContext, libraryId: string, seatId: string, blockId: string) {
  return withTransaction(async (tx) => {
    await lockForOwnerWrite(tx, ctx, libraryId);
    if ((await findSeat(tx, libraryId, seatId)) === null) throw seatNotFound();
    const block = await findActiveBlock(tx, seatId, blockId);
    const removedAt = new Date();
    if (block === null || !(await markBlockRemoved(tx, blockId, ctx.actor.userId, removedAt))) {
      throw new AppError('NOT_FOUND', { message: 'Block not found' });
    }
    await recordAudit(tx, ctx, { action: 'seat.unblocked', entityType: 'seat', entityId: seatId, before: toBlockDto(block) });
    return toBlockDto({ ...block, removedAt, removedById: ctx.actor.userId });
  });
}
