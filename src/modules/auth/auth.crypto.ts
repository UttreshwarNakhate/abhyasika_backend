import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

/** 6-digit code from a CSPRNG (leading zeros kept). */
export function generateOtp(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/**
 * HMAC keyed with OTP_HASH_SECRET and bound to the phone: the 10^6 code space cannot be
 * brute-forced from a leaked table, and a hash is useless for any other number.
 */
export function hashOtp(phone: string, code: string): string {
  return createHmac('sha256', env.OTP_HASH_SECRET).update(`${phone}:${code}`).digest('hex');
}

export function otpMatches(storedHash: string, phone: string, code: string): boolean {
  const expected = Buffer.from(storedHash, 'hex');
  const actual = Buffer.from(hashOtp(phone, code), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Opaque 256-bit refresh token. Only its SHA-256 is stored, so a DB leak cannot be replayed. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/** No secret needed: the token itself has 256 bits of entropy. */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
