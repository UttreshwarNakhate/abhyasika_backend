import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import type { PaginationQuery } from '../../shared/http/pagination.js';
import { toSkipTake } from '../../shared/http/pagination.js';

export interface AuditLogInsert {
  createdBy: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  reason?: string | null;
  requestId: string | null;
  ip: string | null;
}

export async function insertAuditLog(db: DbClient, entry: AuditLogInsert): Promise<void> {
  await db.auditLog.create({
    data: {
      createdBy: entry.createdBy,
      updatedBy: entry.createdBy,
      actorRole: entry.actorRole,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      ...(entry.before !== undefined && { before: entry.before }),
      ...(entry.after !== undefined && { after: entry.after }),
      reason: entry.reason ?? null,
      requestId: entry.requestId,
      ip: entry.ip,
    },
  });
}

export interface AuditLogFilters {
  entityType?: string | undefined;
  entityId?: string | undefined;
  action?: string | undefined;
  createdBy?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

function where(f: AuditLogFilters): Prisma.AuditLogWhereInput {
  return {
    ...(f.entityType !== undefined && { entityType: f.entityType }),
    ...(f.entityId !== undefined && { entityId: f.entityId }),
    ...(f.action !== undefined && { action: f.action }),
    ...(f.createdBy !== undefined && { createdBy: f.createdBy }),
    ...((f.from !== undefined || f.to !== undefined) && {
      createdAt: { ...(f.from && { gte: f.from }), ...(f.to && { lt: f.to }) },
    }),
  };
}

export async function listAuditLogs(db: DbClient, filters: AuditLogFilters, page: PaginationQuery) {
  const w = where(filters);
  const [items, total] = await Promise.all([
    db.auditLog.findMany({ where: w, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
    db.auditLog.count({ where: w }),
  ]);
  return { items, total };
}
