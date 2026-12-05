import { z } from 'zod';
import { paginationQuery } from '../../shared/http/pagination.js';
import { MAX_QUANTITY, SEAT_TYPE_PATTERN } from '../libraries/pricing.rules.js';
import { calendarDate } from '../seats/seat.schema.js';

/** Public (no login) catalogue queries. */

const place = z.string().trim().min(2).max(100);

export const searchLibrariesQuery = paginationQuery.extend({
  city: place.optional(),
  area: place.optional(),
  /** Partial, case-insensitive match on library name or area. */
  q: z.string().trim().min(2).max(100).optional(),
});

export const availabilityQuery = z
  .object({
    bookingType: z.enum(['daily', 'monthly']),
    startDate: calendarDate,
    /** Days (daily) or months (monthly). [PCC B2] daily 1-30, monthly 1-6. */
    quantity: z.coerce.number().int().min(1).default(1),
    seatType: z.string().trim().regex(SEAT_TYPE_PATTERN).optional(),
  })
  .superRefine((q, ctx) => {
    if (q.quantity > MAX_QUANTITY[q.bookingType]) {
      ctx.addIssue({ code: 'custom', path: ['quantity'], message: `must be at most ${MAX_QUANTITY[q.bookingType]} for ${q.bookingType} bookings` });
    }
  });

export type SearchLibrariesQuery = z.infer<typeof searchLibrariesQuery>;
export type AvailabilityQuery = z.infer<typeof availabilityQuery>;
