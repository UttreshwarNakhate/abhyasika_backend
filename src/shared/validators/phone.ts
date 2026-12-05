import { z } from 'zod';

/** Indian mobile numbers in E.164: +91 followed by 10 digits starting with 6-9. */
export const INDIAN_MOBILE_E164 = /^\+91[6-9]\d{9}$/;

/**
 * Normalises common input forms to E.164, or returns null:
 *   9876543210 · 09876543210 · 919876543210 · +91 98765-43210 → +919876543210
 */
export function normalizeIndianMobile(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, '');
  let national: string | undefined;
  if (/^\+91\d{10}$/.test(digits)) national = digits.slice(3);
  else if (/^91\d{10}$/.test(digits)) national = digits.slice(2);
  else if (/^0\d{10}$/.test(digits)) national = digits.slice(1);
  else if (/^\d{10}$/.test(digits)) national = digits;
  if (national === undefined) return null;
  const e164 = `+91${national}`;
  return INDIAN_MOBILE_E164.test(e164) ? e164 : null;
}

/** V1 accepts Indian mobile numbers only. Output is always E.164. */
export const phoneSchema = z
  .string()
  .trim()
  .max(20)
  .transform((value, ctx) => {
    const normalized = normalizeIndianMobile(value);
    if (normalized === null) {
      ctx.addIssue({ code: 'custom', message: 'must be a valid Indian mobile number' });
      return z.NEVER;
    }
    return normalized;
  });

/** Last 4 digits only, for logs. */
export function maskPhone(phone: string): string {
  return `${'*'.repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}`;
}
