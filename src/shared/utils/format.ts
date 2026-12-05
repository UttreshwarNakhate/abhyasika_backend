import { z } from 'zod';
import { bigintJsonReplacer } from '../http/response.js';

/** PostgreSQL `date` values arrive as UTC midnight; the API exposes them as YYYY-MM-DD. */
export function toDateOnly(value: Date): string;
export function toDateOnly(value: Date | null): string | null;
export function toDateOnly(value: Date | null): string | null {
  return value === null ? null : value.toISOString().slice(0, 10);
}

/** PostgreSQL `time` values arrive as 1970-01-01THH:MM:SSZ; the API exposes HH:MM. */
export function toTimeOfDay(value: Date | null): string | null {
  return value === null ? null : value.toISOString().slice(11, 16);
}

export function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

/** Search key for free-text places: trimmed, lower-case, single spaces. */
export function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Converts a value to something storable in a JSON column (BigInt → number, Date → ISO). */
export function toJsonValue(value: unknown): unknown {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value, bigintJsonReplacer));
}

/** Integer paise in request bodies. */
export const paiseSchema = z
  .number()
  .int()
  .refine((n) => Number.isSafeInteger(n), 'must be a safe integer');

export const dateOnlySchema = z.iso.date();
