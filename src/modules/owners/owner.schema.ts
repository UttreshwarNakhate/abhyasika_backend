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

// ── Vendor surface (the owner's own profile) ───────────────────────────────────

export const registerOwnerBody = z.object({ businessName: z.string().trim().min(2).max(150) }).strict();
export const updateOwnerProfileBody = registerOwnerBody;

export type RegisterOwnerBody = z.infer<typeof registerOwnerBody>;
