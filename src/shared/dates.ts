import type { BookingType } from '../generated/prisma/client.js';

/**
 * Calendar-date helpers. Booking and block dates are plain calendar dates (YYYY-MM-DD, the
 * PostgreSQL `date` type) in the library's local time zone, Asia/Kolkata. Arithmetic is done on
 * UTC-midnight Date values so no time zone or DST can shift a day.
 */

export const LOCAL_TIME_ZONE = 'Asia/Kolkata';

const DAY_MS = 86_400_000;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const localDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: LOCAL_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function toUtcDate(date: string): Date {
  const match = DATE_PATTERN.exec(date);
  if (match === null) throw new RangeError(`Not a YYYY-MM-DD date: ${date}`);
  const [, y, m, d] = match;
  const value = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (value.toISOString().slice(0, 10) !== date) throw new RangeError(`Not a real calendar date: ${date}`);
  return value;
}

const fromUtcDate = (value: Date): string => value.toISOString().slice(0, 10);

/** True for a real calendar date in YYYY-MM-DD form (rejects 2027-02-30). */
export function isCalendarDate(date: string): boolean {
  try {
    toUtcDate(date);
    return true;
  } catch {
    return false;
  }
}

/** Today's date in Asia/Kolkata. */
export function todayLocal(now: Date = new Date()): string {
  return localDateFormat.format(now);
}

export function addDays(date: string, days: number): string {
  return fromUtcDate(new Date(toUtcDate(date).getTime() + days * DAY_MS));
}

/** Whole days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcDate(to).getTime() - toUtcDate(from).getTime()) / DAY_MS);
}

/**
 * Monthly anniversary [PCC B1]: the same day of the month `months` later. When that day does not
 * exist in the target month (31st → February), the anniversary is the 1st of the following month,
 * so a month booked from 31 Jan covers the whole of February.
 */
export function addMonthsAnniversary(date: string, months: number): string {
  const start = toUtcDate(date);
  const day = start.getUTCDate();
  const target = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + months, 1));
  const daysInTarget = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  if (day <= daysInTarget) target.setUTCDate(day);
  else target.setUTCMonth(target.getUTCMonth() + 1, 1);
  return fromUtcDate(target);
}

export interface BookingPeriod {
  startDate: string;
  /** Inclusive (bookings.end_date). */
  endDate: string;
  /** Calendar days covered, start and end included. */
  days: number;
}

/**
 * The dates a booking covers. Daily: `quantity` consecutive days (matches the DB CHECK
 * bookings_daily_period_chk). Monthly [PCC B1]: from the start date up to the day before the
 * `quantity`-th monthly anniversary, e.g. 15 Jan × 1 month = 15 Jan – 14 Feb.
 */
export function bookingPeriod(bookingType: BookingType, startDate: string, quantity: number): BookingPeriod {
  if (!Number.isInteger(quantity) || quantity < 1) throw new RangeError(`Quantity must be a positive integer, got ${quantity}`);
  const endDate = bookingType === 'daily' ? addDays(startDate, quantity - 1) : addDays(addMonthsAnniversary(startDate, quantity), -1);
  return { startDate, endDate, days: daysBetween(startDate, endDate) + 1 };
}
