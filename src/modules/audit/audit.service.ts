import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import type { DbClient } from '../../db/transaction.js';
import { pageMeta, type PaginationQuery } from '../../shared/http/pagination.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { parseDateOnly, toJsonValue } from '../../shared/utils/format.js';
import { insertAuditLog, listAuditLogs as listAuditLogRows } from './audit.repository.js';
import type { ListAuditLogsQuery } from './audit.schema.js';

export interface AuditEvent {
  /** `<entity>.<verb>`, e.g. library.approved, payout.recorded */
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

/** Writes an audit record. Call inside the same transaction as the change it describes. */
export async function recordAudit(db: DbClient, ctx: RequestContext, event: AuditEvent): Promise<void> {
  await insertAuditLog(db, {
    createdBy: ctx.actor.userId,
    actorRole: ctx.actor.actingRole ?? null,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    before: toJsonValue(event.before) as Prisma.InputJsonValue | undefined,
    after: toJsonValue(event.after) as Prisma.InputJsonValue | undefined,
    reason: event.reason ?? null,
    requestId: ctx.requestId,
    ip: ctx.ip,
  });
}

export async function listAuditLogs(query: ListAuditLogsQuery) {
  const { page, limit, from, to, ...filters } = query;
  const pagination: PaginationQuery = { page, limit };
  const { items, total } = await listAuditLogRows(
    prisma,
    {
      ...filters,
      from: from === undefined ? undefined : parseDateOnly(from),
      // `to` is inclusive for callers: include the whole day.
      to: to === undefined ? undefined : new Date(parseDateOnly(to).getTime() + 86_400_000),
    },
    pagination,
  );
  return { items, meta: pageMeta(pagination, total) };
}
