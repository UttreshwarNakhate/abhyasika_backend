import { z } from 'zod';
import { paginationQuery } from '../../shared/http/pagination.js';
import { dateOnlySchema, paiseSchema } from '../../shared/utils/format.js';

export const listOwnerBalancesQuery = paginationQuery.extend({
  /** Matches business name, owner name or phone (partial). */
  q: z.string().trim().min(1).max(100).optional(),
  /** Only owners who still owe commission. */
  onlyOutstanding: z.stringbool().optional(),
});

export const ownerIdParams = z.object({ ownerId: z.uuid() });
export const ledgerQuery = paginationQuery;
export const payoutIdParams = z.object({ payoutId: z.uuid() });

export const SETTLEMENT_METHODS = ['bank_transfer', 'upi', 'cash', 'cheque', 'other'] as const;

/** V1 records commission received from owners (direction owner_to_platform). */
export const recordSettlementBody = z.discriminatedUnion('entryType', [
  z.object({
    entryType: z.literal('payment'),
    ownerId: z.uuid(),
    /** Positive integer paise received from the owner. */
    amountPaise: paiseSchema.positive(),
    paidOn: dateOnlySchema,
    method: z.enum(SETTLEMENT_METHODS),
    /** Bank/UPI transaction reference; recorded at most once. */
    reference: z.string().trim().toUpperCase().min(3).max(100).optional(),
    note: z.string().trim().max(500).optional(),
  }),
  z.object({
    entryType: z.literal('adjustment'),
    ownerId: z.uuid(),
    /** Signed paise. Positive = credit to the owner (reduces outstanding); negative = debit. */
    amountPaise: paiseSchema.refine((n) => n !== 0, 'must not be zero'),
    note: z.string().trim().min(3).max(500),
  }),
]);

export const reverseSettlementBody = z.object({ reason: z.string().trim().min(3).max(500) });

export type ListOwnerBalancesQuery = z.infer<typeof listOwnerBalancesQuery>;
export type RecordSettlementBody = z.infer<typeof recordSettlementBody>;
