import { describe, expect, it } from 'vitest';
import { addDays, addMonthsAnniversary, bookingPeriod, daysBetween, isCalendarDate, todayLocal } from './dates.js';

describe('todayLocal', () => {
  it('uses Asia/Kolkata (UTC+05:30), not the server time zone', () => {
    expect(todayLocal(new Date('2027-03-10T18:29:59Z'))).toBe('2027-03-10');
    expect(todayLocal(new Date('2027-03-10T18:30:00Z'))).toBe('2027-03-11');
  });
});

describe('calendar arithmetic', () => {
  it('validates real calendar dates', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2027-02-29')).toBe(false);
    expect(isCalendarDate('2027-13-01')).toBe(false);
    expect(isCalendarDate('27-01-01')).toBe(false);
  });

  it('adds days across month and year ends', () => {
    expect(addDays('2027-12-31', 1)).toBe('2028-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(daysBetween('2027-12-25', '2028-01-05')).toBe(11);
  });

  it('rolls a missing anniversary day over to the 1st of the next month', () => {
    expect(addMonthsAnniversary('2027-01-15', 1)).toBe('2027-02-15');
    expect(addMonthsAnniversary('2027-01-31', 1)).toBe('2027-03-01');
    expect(addMonthsAnniversary('2028-01-31', 1)).toBe('2028-03-01');
    expect(addMonthsAnniversary('2028-01-29', 1)).toBe('2028-02-29');
    expect(addMonthsAnniversary('2027-12-10', 1)).toBe('2028-01-10');
    expect(addMonthsAnniversary('2027-08-31', 6)).toBe('2028-03-01'); // 31 Feb → 1 Mar
  });
});

describe('bookingPeriod', () => {
  it('daily: quantity consecutive days', () => {
    expect(bookingPeriod('daily', '2027-01-30', 3)).toEqual({ startDate: '2027-01-30', endDate: '2027-02-01', days: 3 });
    expect(bookingPeriod('daily', '2027-05-05', 1)).toEqual({ startDate: '2027-05-05', endDate: '2027-05-05', days: 1 });
  });

  it('monthly: up to the day before the anniversary', () => {
    expect(bookingPeriod('monthly', '2027-01-15', 1)).toEqual({ startDate: '2027-01-15', endDate: '2027-02-14', days: 31 });
    expect(bookingPeriod('monthly', '2027-02-01', 1)).toMatchObject({ endDate: '2027-02-28', days: 28 });
    expect(bookingPeriod('monthly', '2028-02-01', 1)).toMatchObject({ endDate: '2028-02-29', days: 29 });
    expect(bookingPeriod('monthly', '2027-12-20', 2)).toMatchObject({ endDate: '2028-02-19' });
    // 31 Jan: covers all of February; consecutive months never leave a gap or overlap.
    expect(bookingPeriod('monthly', '2027-01-31', 1)).toMatchObject({ endDate: '2027-02-28' });
    expect(bookingPeriod('monthly', '2027-01-31', 2)).toMatchObject({ endDate: '2027-03-30' });
  });

  it('rejects invalid input', () => {
    expect(() => bookingPeriod('daily', '2027-01-01', 0)).toThrow(RangeError);
    expect(() => bookingPeriod('monthly', '2027-02-30', 1)).toThrow(RangeError);
  });
});
