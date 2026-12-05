import { z } from 'zod';
import { paginationQuery } from '../../shared/http/pagination.js';
import { dateOnlySchema } from '../../shared/utils/format.js';

export const BOOKING_STATUSES = ['pending_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled'] as const;
export const PAYMENT_MODES = ['online_qr', 'on_site'] as const;
export const BOOKING_TYPES = ['daily', 'monthly'] as const;

export const listBookingsQuery = paginationQuery.extend({
  status: z.enum(BOOKING_STATUSES).optional(),
  bookingType: z.enum(BOOKING_TYPES).optional(),
  paymentMode: z.enum(PAYMENT_MODES).optional(),
  libraryId: z.uuid().optional(),
  studentId: z.uuid().optional(),
  bookingRef: z.string().trim().toUpperCase().min(6).max(16).optional(),
  /** true = open exception cases (e.g. money received after the seat was re-assigned). */
  needsResolution: z.stringbool().optional(),
  /** Bookings whose period overlaps [from, to] (inclusive, YYYY-MM-DD). */
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
});

export const bookingIdParams = z.object({ bookingId: z.uuid() });

export const cancelBookingBody = z.object({ reason: z.string().trim().min(3).max(500) });

export type ListBookingsQuery = z.infer<typeof listBookingsQuery>;
