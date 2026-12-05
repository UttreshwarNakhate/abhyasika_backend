import { z } from 'zod';
import { daysBetween, isCalendarDate } from '../../shared/dates.js';
import { SEAT_TYPE_PATTERN } from '../libraries/pricing.rules.js';
import { MAX_BLOCK_DAYS, MAX_GRID_DIMENSION, SEAT_LABEL_PATTERN } from './seat.rules.js';

/** Request schemas for owner seat management. Bodies are strict (no mass assignment). */

const seatType = z.string().trim().regex(SEAT_TYPE_PATTERN, 'must be a lower-case slug (a-z, 0-9, _), e.g. standard or ac');
const seatLabel = z.string().trim().toUpperCase().regex(SEAT_LABEL_PATTERN, 'must be 1-20 characters: letters, digits, - or _');
const position = z.number().int().min(1).max(999);

export const calendarDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date YYYY-MM-DD')
  .refine(isCalendarDate, 'must be a real calendar date');

export const seatIdParams = z.object({ libraryId: z.uuid(), seatId: z.uuid() });
export const blockIdParams = seatIdParams.extend({ blockId: z.uuid() });

export const createGridBody = z
  .object({
    rows: z.number().int().min(1).max(MAX_GRID_DIMENSION),
    cols: z.number().int().min(1).max(MAX_GRID_DIMENSION),
    seatType: seatType.default('standard'),
    /** First row number. Default: the row after the current last row, so grids can be appended. */
    startRow: position.optional(),
    /** Optional label prefix, e.g. "AC-" gives AC-A1, AC-A2, … */
    labelPrefix: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_-]{0,8}$/, 'must be up to 8 characters: letters, digits, - or _')
      .default(''),
  })
  .strict();

export const createSeatBody = z
  .object({ label: seatLabel, rowNo: position, colNo: position, seatType: seatType.default('standard') })
  .strict();

export const updateSeatBody = z
  .object({ label: seatLabel.optional(), rowNo: position.optional(), colNo: position.optional(), seatType: seatType.optional() })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Provide at least one field to update' });

export const createBlockBody = z
  .object({
    startDate: calendarDate,
    /** Inclusive. */
    endDate: calendarDate,
    reason: z.string().trim().min(3).max(300).nullable().default(null),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!isCalendarDate(b.startDate) || !isCalendarDate(b.endDate)) return;
    const days = daysBetween(b.startDate, b.endDate);
    if (days < 0) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'must be on or after startDate' });
    else if (days + 1 > MAX_BLOCK_DAYS) ctx.addIssue({ code: 'custom', path: ['endDate'], message: `a block may cover at most ${MAX_BLOCK_DAYS} days` });
  });

export const listBlocksQuery = z.object({
  /** upcoming (default) = not removed and not yet ended; all = full history including removed blocks. */
  scope: z.enum(['upcoming', 'all']).default('upcoming'),
});

export type CreateGridBody = z.infer<typeof createGridBody>;
export type CreateSeatBody = z.infer<typeof createSeatBody>;
export type UpdateSeatBody = z.infer<typeof updateSeatBody>;
export type CreateBlockBody = z.infer<typeof createBlockBody>;
export type ListBlocksQuery = z.infer<typeof listBlocksQuery>;
