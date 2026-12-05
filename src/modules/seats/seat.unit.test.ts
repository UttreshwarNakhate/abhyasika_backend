import { describe, expect, it } from 'vitest';
import { availabilityQuery } from '../catalog/catalog.schema.js';
import { buildGrid, rowLetters } from './seat.rules.js';
import { createBlockBody, createGridBody, createSeatBody, updateSeatBody } from './seat.schema.js';

describe('rowLetters', () => {
  it('uses spreadsheet-style letters', () => {
    expect([1, 2, 26, 27, 28, 52, 53, 702, 703].map(rowLetters)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
    expect(() => rowLetters(0)).toThrow(RangeError);
  });
});

describe('buildGrid', () => {
  it('labels row by row with an optional prefix', () => {
    expect(buildGrid(2, 3, 1)).toEqual([
      { label: 'A1', rowNo: 1, colNo: 1 },
      { label: 'A2', rowNo: 1, colNo: 2 },
      { label: 'A3', rowNo: 1, colNo: 3 },
      { label: 'B1', rowNo: 2, colNo: 1 },
      { label: 'B2', rowNo: 2, colNo: 2 },
      { label: 'B3', rowNo: 2, colNo: 3 },
    ]);
    expect(buildGrid(1, 2, 4, 'AC-').map((s) => s.label)).toEqual(['AC-D1', 'AC-D2']);
  });
});

describe('seat schemas', () => {
  it('normalises labels and prefixes to upper case and rejects unknown fields', () => {
    expect(createSeatBody.parse({ label: ' a12 ', rowNo: 1, colNo: 12 })).toEqual({ label: 'A12', rowNo: 1, colNo: 12, seatType: 'standard' });
    expect(createGridBody.parse({ rows: 2, cols: 5, labelPrefix: 'ac-' })).toMatchObject({ seatType: 'standard', labelPrefix: 'AC-' });
    expect(createGridBody.safeParse({ rows: 51, cols: 1 }).success).toBe(false);
    expect(createSeatBody.safeParse({ label: 'A 1', rowNo: 1, colNo: 1 }).success).toBe(false);
    expect(createSeatBody.safeParse({ label: 'A1', rowNo: 1, colNo: 1, status: 'inactive' }).success).toBe(false);
    expect(updateSeatBody.safeParse({}).success).toBe(false);
  });

  it('validates block ranges', () => {
    expect(createBlockBody.parse({ startDate: '2027-01-01', endDate: '2027-01-01' })).toEqual({ startDate: '2027-01-01', endDate: '2027-01-01', reason: null });
    expect(createBlockBody.safeParse({ startDate: '2027-01-02', endDate: '2027-01-01' }).success).toBe(false);
    expect(createBlockBody.safeParse({ startDate: '2027-02-30', endDate: '2027-03-01' }).success).toBe(false);
    expect(createBlockBody.safeParse({ startDate: '2027-01-01', endDate: '2028-01-02' }).success).toBe(false); // 367 days
  });

  it('limits availability quantity per plan', () => {
    expect(availabilityQuery.parse({ bookingType: 'monthly', startDate: '2027-01-01' })).toMatchObject({ quantity: 1 });
    expect(availabilityQuery.safeParse({ bookingType: 'monthly', startDate: '2027-01-01', quantity: '7' }).success).toBe(false);
    expect(availabilityQuery.safeParse({ bookingType: 'daily', startDate: '2027-01-01', quantity: '30' }).success).toBe(true);
  });
});
