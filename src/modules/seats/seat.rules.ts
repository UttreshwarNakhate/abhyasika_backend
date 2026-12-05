/**
 * Seat layout rules (pure). A library's seats form a grid: row_no × col_no, each with a label
 * students see (A1, A2, …, B1, …) and a seat type slug that must have a price.
 */

/** Upper bound on seats per library (all statuses). Guards bulk creation; raise if a client needs more. */
export const MAX_SEATS_PER_LIBRARY = 500;

/** Largest grid created in one request. */
export const MAX_GRID_DIMENSION = 50;

/** Longest block in one request (blocks can be chained). */
export const MAX_BLOCK_DAYS = 366;

/** Seat labels: upper-case letters, digits, '-' and '_' (e.g. A1, AC-12). Stored upper-case. */
export const SEAT_LABEL_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,19}$/;

/** 1 → A, 26 → Z, 27 → AA, 28 → AB … (spreadsheet-style row letters). */
export function rowLetters(rowNo: number): string {
  if (!Number.isInteger(rowNo) || rowNo < 1) throw new RangeError(`Row must be a positive integer, got ${rowNo}`);
  let n = rowNo;
  let letters = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    letters = String.fromCharCode(65 + r) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

export interface GridSeat {
  label: string;
  rowNo: number;
  colNo: number;
}

/** Seats of a rows × cols block starting at `startRow`, labelled `<prefix><row letters><col>`. */
export function buildGrid(rows: number, cols: number, startRow: number, labelPrefix = ''): GridSeat[] {
  const seats: GridSeat[] = [];
  for (let r = 0; r < rows; r++) {
    const rowNo = startRow + r;
    for (let colNo = 1; colNo <= cols; colNo++) {
      seats.push({ label: `${labelPrefix}${rowLetters(rowNo)}${colNo}`, rowNo, colNo });
    }
  }
  return seats;
}
