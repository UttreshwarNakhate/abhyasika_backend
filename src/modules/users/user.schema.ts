import { z } from 'zod';
import { ROLE_CODES } from '../../shared/auth/actor.js';
import { paginationQuery } from '../../shared/http/pagination.js';

export const listUsersQuery = paginationQuery.extend({
  role: z.enum(ROLE_CODES).optional(),
  /** Matches phone or name (case-insensitive, partial). */
  q: z.string().trim().min(1).max(100).optional(),
  isActive: z.stringbool().optional(),
});

export const userIdParams = z.object({ userId: z.uuid() });

export const userStatusBody = z.object({
  reason: z.string().trim().min(3).max(500),
});

export type ListUsersQuery = z.infer<typeof listUsersQuery>;
