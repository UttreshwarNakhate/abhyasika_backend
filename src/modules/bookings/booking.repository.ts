import type { BookingStatus, Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { toSkipTake, type PaginationQuery } from '../../shared/http/pagination.js';
import { parseDateOnly } from '../../shared/utils/format.js';
import type { ListBookingsQuery } from './booking.schema.js';

const bookingSelect = {
  id: true,
  bookingRef: true,
  studentId: true,
  libraryId: true,
  seatId: true,
  bookingType: true,
  paymentMode: true,
  quantity: true,
  startDate: true,
  endDate: true,
  seatType: true,
  unitPricePaise: true,
  extraChargePaise: true,
  amountPaise: true,
  commissionBp: true,
  commissionPaise: true,
  ownerAmountPaise: true,
  status: true,
  holdExpiresAt: true,
  confirmedAt: true,
  confirmedById: true,
  cancelledAt: true,
  cancelledById: true,
  cancelReason: true,
  resolutionRequiredAt: true,
  resolutionReason: true,
  resolvedAt: true,
  resolvedById: true,
  resolutionNote: true,
  createdAt: true,
  updatedAt: true,
  student: { select: { name: true, phone: true } },
  library: { select: { name: true, ownerId: true } },
  seat: { select: { label: true } },
} satisfies Prisma.BookingSelect;

export type BookingRow = Prisma.BookingGetPayload<{ select: typeof bookingSelect }>;

const paymentSelect = {
  id: true,
  method: true,
  amountPaise: true,
  claimedAmountPaise: true,
  receivedAmountPaise: true,
  status: true,
  payerReference: true,
  proofPath: true,
  submittedAt: true,
  verifiedById: true,
  verifiedAt: true,
  rejectionReason: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PaymentSelect;

function buildWhere(f: Omit<ListBookingsQuery, 'page' | 'limit'>): Prisma.BookingWhereInput {
  return {
    ...(f.status !== undefined && { status: f.status }),
    ...(f.bookingType !== undefined && { bookingType: f.bookingType }),
    ...(f.paymentMode !== undefined && { paymentMode: f.paymentMode }),
    ...(f.libraryId !== undefined && { libraryId: f.libraryId }),
    ...(f.studentId !== undefined && { studentId: f.studentId }),
    ...(f.bookingRef !== undefined && { bookingRef: f.bookingRef }),
    // Open exception cases (G4): flagged and not yet closed by an admin.
    ...(f.needsResolution === true && { resolutionRequiredAt: { not: null }, resolvedAt: null }),
    ...(f.needsResolution === false && { OR: [{ resolutionRequiredAt: null }, { resolvedAt: { not: null } }] }),
    // Period overlap with [from, to]: start <= to AND end >= from.
    ...(f.to !== undefined && { startDate: { lte: parseDateOnly(f.to) } }),
    ...(f.from !== undefined && { endDate: { gte: parseDateOnly(f.from) } }),
  };
}

export async function listBookings(db: DbClient, filters: Omit<ListBookingsQuery, 'page' | 'limit'>, page: PaginationQuery) {
  const where = buildWhere(filters);
  const [items, total] = await Promise.all([
    db.booking.findMany({ where, select: bookingSelect, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
    db.booking.count({ where }),
  ]);
  return { items, total };
}

export async function findBooking(db: DbClient, bookingId: string) {
  return db.booking.findUnique({
    where: { id: bookingId },
    select: { ...bookingSelect, payments: { select: paymentSelect, orderBy: { createdAt: 'asc' } } },
  });
}

export async function cancelBookingRow(
  db: DbClient,
  bookingId: string,
  from: readonly BookingStatus[],
  actorId: string,
  reason: string,
): Promise<boolean> {
  const { count } = await db.booking.updateMany({
    where: { id: bookingId, status: { in: [...from] } },
    data: { status: 'cancelled', cancelledAt: new Date(), cancelledById: actorId, cancelReason: reason, updatedBy: actorId },
  });
  return count === 1;
}

/**
 * Cancels in-flight payment attempts (pending / awaiting verification) of a booking. Verified
 * payments are left untouched: that money was really received. The reason is kept on the row
 * (rejection_reason holds the reason for both rejected and cancelled attempts).
 */
export async function cancelOpenPayments(db: DbClient, bookingId: string, actorId: string, reason: string): Promise<number> {
  const { count } = await db.payment.updateMany({
    where: { bookingId, status: { in: ['pending', 'awaiting_verification'] } },
    data: { status: 'cancelled', rejectionReason: reason, updatedBy: actorId },
  });
  return count;
}
