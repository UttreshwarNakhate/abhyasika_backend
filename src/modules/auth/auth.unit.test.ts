import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../config/env.js';
import { maskPhone, normalizeIndianMobile, phoneSchema } from '../../shared/validators/phone.js';
import { generateOtp, generateRefreshToken, hashOtp, hashRefreshToken, otpMatches } from './auth.crypto.js';

describe('Indian mobile normalisation', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['(+91) 6000000000', '+916000000000'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeIndianMobile(input)).toBe(expected);
  });

  it.each(['5876543210', '987654321', '98765432101', '+1 2025550123', '+92 3001234567', 'abcdefghij', ''])('rejects %s', (input) => {
    expect(normalizeIndianMobile(input)).toBeNull();
    expect(phoneSchema.safeParse(input).success).toBe(false);
  });

  it('masks all but the last 4 digits', () => {
    expect(maskPhone('+919876543210')).toBe('*********3210');
  });
});

describe('auth crypto', () => {
  it('generates 6-digit OTPs, including leading zeros', () => {
    const codes = Array.from({ length: 2000 }, generateOtp);
    expect(codes.every((c) => /^\d{6}$/.test(c))).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(1900);
  });

  it('binds OTP hashes to the phone and compares safely', () => {
    const hash = hashOtp('+919876543210', '123456');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('123456');
    expect(otpMatches(hash, '+919876543210', '123456')).toBe(true);
    expect(otpMatches(hash, '+919876543210', '123457')).toBe(false);
    expect(otpMatches(hash, '+919876543211', '123456')).toBe(false);
  });

  it('creates high-entropy refresh tokens and stores only their hash', () => {
    const token = generateRefreshToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateRefreshToken()).not.toBe(token);
    expect(hashRefreshToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashRefreshToken(token)).toBe(hashRefreshToken(token));
  });
});

describe('OTP configuration', () => {
  const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/db', JWT_ACCESS_SECRET: 'x'.repeat(32), OTP_HASH_SECRET: 'y'.repeat(32) };

  it('refuses the console OTP provider in production', () => {
    expect(() => parseEnv({ ...base, NODE_ENV: 'production' })).toThrow(/OTP_PROVIDER/);
    expect(() => parseEnv({ ...base, NODE_ENV: 'development' })).not.toThrow();
  });

  it('requires a strong OTP hash secret', () => {
    expect(() => parseEnv({ ...base, OTP_HASH_SECRET: 'short' })).toThrow(/OTP_HASH_SECRET/);
  });
});
