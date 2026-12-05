import { z } from 'zod';
import { paginationQuery } from '../../shared/http/pagination.js';

export const PAYMENT_STATUSES = ['created', 'submitted', 'paid', 'failed'] as const;

export const listPaymentsQuery = paginationQuery.extend({
  status: z.enum(PAYMENT_STATUSES).optional(),
  method: z.enum(['online_qr', 'on_site']).optional(),
  libraryId: z.uuid().optional(),
  bookingId: z.uuid().optional(),
  /** UTR / reference (exact, case-insensitive). */
  reference: z.string().trim().toUpperCase().min(6).max(30).optional(),
  /** Paid after the seat was re-assigned; owner must refund offline. */
  lateConflict: z.stringbool().optional(),
  /** Submitted UTRs still unverified after verification_sla_hours. */
  overdue: z.stringbool().optional(),
});

export const paymentIdParams = z.object({ paymentId: z.uuid() });

export type ListPaymentsQuery = z.infer<typeof listPaymentsQuery>;
