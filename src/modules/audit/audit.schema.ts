import { z } from 'zod';
import { paginationQuery } from '../../shared/http/pagination.js';
import { dateOnlySchema } from '../../shared/utils/format.js';

export const listAuditLogsQuery = paginationQuery.extend({
  entityType: z.string().trim().min(1).max(50).optional(),
  entityId: z.string().trim().min(1).max(100).optional(),
  action: z.string().trim().min(1).max(100).optional(),
  /** Actor user id. */
  createdBy: z.uuid().optional(),
  /** Inclusive date range on created_at (UTC dates). */
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuery>;
