import { z } from 'zod';
import { paginationQuery } from '../../shared/http/pagination.js';

export const LIBRARY_STATUSES = ['draft', 'pending', 'approved', 'rejected', 'suspended'] as const;

export const listLibrariesQuery = paginationQuery.extend({
  status: z.enum(LIBRARY_STATUSES).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  /** Matches library name (partial, case-insensitive). */
  q: z.string().trim().min(1).max(100).optional(),
  ownerId: z.uuid().optional(),
});

export const libraryIdParams = z.object({ libraryId: z.uuid() });

export const optionalReasonBody = z.object({ reason: z.string().trim().min(3).max(500).optional() });
export const requiredReasonBody = z.object({ reason: z.string().trim().min(3).max(500) });

export type ListLibrariesQuery = z.infer<typeof listLibrariesQuery>;
