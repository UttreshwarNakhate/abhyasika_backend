import { Prisma } from '../generated/prisma/client.js';
import { prisma } from './prisma.js';

/** Either the root client or an interactive-transaction client. Repositories accept both. */
export type DbClient = typeof prisma | Prisma.TransactionClient;

/**
 * Short interactive transaction. Never call external services (SMS, push, storage) inside:
 * the transaction holds row locks and a pooled connection until it finishes.
 */
export function withTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, { maxWait: 5_000, timeout: 10_000 });
}

/**
 * Name of the violated constraint (unique, exclusion, check, FK) if `err` is a database
 * constraint error, otherwise null. Used to map specific constraints to domain errors.
 */
export function getViolatedConstraint(err: unknown): string | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const haystack = `${err.message}\n${JSON.stringify(err.meta ?? {})}`;
  const match = /constraint \\?"([A-Za-z0-9_]+)\\?"/.exec(haystack);
  if (match?.[1] !== undefined) return match[1];
  // Unique violations report the index through meta.target / meta.modelName.
  const target = (err.meta as { target?: unknown } | undefined)?.target;
  if (typeof target === 'string') return target;
  if (Array.isArray(target)) return target.map(String).join(',');
  return null;
}
