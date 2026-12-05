import { toDateOnly } from '../../shared/utils/format.js';

/** Business dates (start/end) are exposed as YYYY-MM-DD, never as timestamps. */
export function toBookingDto<T extends { startDate: Date; endDate: Date }>(row: T) {
  return { ...row, startDate: toDateOnly(row.startDate), endDate: toDateOnly(row.endDate) };
}
