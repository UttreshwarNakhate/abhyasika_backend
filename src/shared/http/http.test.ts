import { describe, expect, it } from 'vitest';
import { pageMeta, paginationQuery, toSkipTake } from './pagination.js';
import { bigintJsonReplacer } from './response.js';

describe('pagination', () => {
  it('defaults and coerces query strings', () => {
    expect(paginationQuery.parse({})).toEqual({ page: 1, limit: 20 });
    expect(paginationQuery.parse({ page: '3', limit: '50' })).toEqual({ page: 3, limit: 50 });
  });

  it('rejects out-of-range values', () => {
    expect(paginationQuery.safeParse({ page: '0' }).success).toBe(false);
    expect(paginationQuery.safeParse({ limit: '101' }).success).toBe(false);
    expect(paginationQuery.safeParse({ page: '1.5' }).success).toBe(false);
  });

  it('computes skip/take and page metadata', () => {
    expect(toSkipTake({ page: 3, limit: 20 })).toEqual({ skip: 40, take: 20 });
    expect(pageMeta({ page: 1, limit: 20 }, 41)).toEqual({ page: 1, limit: 20, total: 41, totalPages: 3 });
    expect(pageMeta({ page: 1, limit: 20 }, 0)).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
  });
});

describe('bigintJsonReplacer', () => {
  it('serialises paise BigInts as JSON integers', () => {
    expect(JSON.stringify({ amountPaise: 150_000n, n: 1 }, bigintJsonReplacer)).toBe('{"amountPaise":150000,"n":1}');
  });

  it('fails loudly instead of losing precision', () => {
    expect(() => JSON.stringify({ v: BigInt(Number.MAX_SAFE_INTEGER) + 1n }, bigintJsonReplacer)).toThrow(RangeError);
  });
});
