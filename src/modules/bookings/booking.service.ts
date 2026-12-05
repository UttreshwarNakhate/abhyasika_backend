import type { BookingStatus } from '../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import { withTransaction } from '../../db/transaction.js';
import { assertTransition, concurrentTransition, type Transition } from '../../shared/domain/status-transition.js';
import { AppError } from '../../shared/errors/app-error.js';
import { pageMeta } from '../../shared/http/pagination.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { recordAudit } from '../audit/audit.service.js';
import { createNotification } from '../notifications/notification.repository.js';
import { toBookingDto } from './booking.mapper.js';
import { cancelBookingRow, cancelOpenPayments, findBooking, listBookings as listBookingRows } from './booking.repository.js';
import type { ListBookingsQuery } from './booking.schema.js';

/** [PCC B5] V1 default: only an admin may cancel a booking that is still active. */
export const ADMIN_CANCEL: Transition<BookingStatus> = {
  from: ['pending_payment', 'payment_submitted', 'confirmed'],
  to: 'cancelled',
};

export async function listBookings(query: ListBookingsQuery) {
  const { page, limit, ...filters } = query;
  const { items, total } = await listBookingRows(prisma, filters, { page, limit });
  return { items: items.map(toBookingDto), meta: pageMeta({ page, limit }, total) };
}

export async function getBooking(bookingId: string) {
  const row = await findBooking(prisma, bookingId);
  if (row === null) throw new AppError('NOT_FOUND', { message: 'Booking not found' });
  return toBookingDto(row);
}

/**
 * Admin cancellation (dispute resolution). Releases the seat immediately (cancelled is not an
 * active status for the overlap constraint). Open payment attempts are cancelled; a payment
 * that was already verified stays `verified`: the refund happens offline between owner and student.
 */
export async function cancelBookingByAdmin(ctx: RequestContext, bookingId: string, reason: string) {
  await withTransaction(async (tx) => {
    const booking = await findBooking(tx, bookingId);
    if (booking === null) throw new AppError('NOT_FOUND', { message: 'Booking not found' });
    assertTransition(booking.status, ADMIN_CANCEL, 'cancel booking');

    if (!(await cancelBookingRow(tx, bookingId, ADMIN_CANCEL.from, ctx.actor.userId, reason))) {
      throw concurrentTransition('cancel booking');
    }
    const cancelledPayments = await cancelOpenPayments(tx, bookingId, ctx.actor.userId, `Booking cancelled by admin: ${reason}`);
    const paid = booking.payments.some((p) => p.status === 'verified');

    await recordAudit(tx, ctx, {
      action: 'booking.cancelled',
      entityType: 'booking',
      entityId: bookingId,
      before: { status: booking.status },
      after: { status: 'cancelled', cancelledPayments, refundRequiredOffline: paid },
      reason,
    });
    await createNotification(tx, {
      userId: booking.studentId,
      type: 'booking_cancelled',
      title: 'Booking cancelled',
      body: `Booking ${booking.bookingRef} was cancelled: ${reason}`,
      bookingId,
      data: { bookingId, bookingRef: booking.bookingRef },
      createdBy: ctx.actor.userId,
    });
    await createNotification(tx, {
      userId: booking.library.ownerId,
      type: 'booking_cancelled',
      title: 'Booking cancelled by admin',
      body: paid
        ? `Booking ${booking.bookingRef} was cancelled. The student had paid; please arrange the refund.`
        : `Booking ${booking.bookingRef} was cancelled.`,
      bookingId,
      data: { bookingId, bookingRef: booking.bookingRef, refundRequired: paid },
      createdBy: ctx.actor.userId,
    });
  });

  return getBooking(bookingId);
}
