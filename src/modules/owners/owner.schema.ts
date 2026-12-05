import { z } from 'zod';
import { paginationQuery } from '../../shared/http/pagination.js';

export const OWNER_STATUSES = ['pending', 'approved', 'rejected', 'suspended'] as const;

export const listOwnersQuery = paginationQuery.extend({
  status: z.enum(OWNER_STATUSES).optional(),
  /** Matches business name, owner name or phone (partial). */
  q: z.string().trim().min(1).max(100).optional(),
});

export const ownerIdParams = z.object({ ownerId: z.uuid() });

export const optionalReasonBody = z.object({ reason: z.string().trim().min(3).max(500).optional() });
export const requiredReasonBody = z.object({ reason: z.string().trim().min(3).max(500) });

export type ListOwnersQuery = z.infer<typeof listOwnersQuery>;
