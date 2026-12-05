import type { Response } from 'express';
import type { PageMeta } from './pagination.js';

/** Success envelope: { "data": ... } */
export function sendData<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ data });
}

/** Paginated envelope: { "data": [...], "meta": { page, limit, total, totalPages } } */
export function sendPage<T>(res: Response, items: T[], meta: PageMeta): void {
  res.status(200).json({ data: items, meta });
}

/**
 * JSON replacer installed on the Express app. Money is BigInt paise in the database; on the
 * wire it is a plain integer. Values outside the safe-integer range indicate a bug and fail
 * loudly instead of silently losing precision.
 */
export function bigintJsonReplacer(_key: string, value: unknown): unknown {
  if (typeof value !== 'bigint') return value;
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new RangeError('BigInt value exceeds the safe integer range for JSON serialisation');
  }
  return Number(value);
}
