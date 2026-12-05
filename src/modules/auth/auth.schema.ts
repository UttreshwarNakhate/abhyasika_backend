import { z } from 'zod';
import { phoneSchema } from '../../shared/validators/phone.js';

export const requestOtpBody = z.object({ phone: phoneSchema });

export const verifyOtpBody = z.object({
  phone: phoneSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'must be 6 digits'),
});

export const refreshBody = z.object({
  refreshToken: z.string().min(20).max(200),
});

export type VerifyOtpBody = z.infer<typeof verifyOtpBody>;
