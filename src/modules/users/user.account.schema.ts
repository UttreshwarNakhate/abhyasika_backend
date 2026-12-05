import { z } from 'zod';

export const updateMeBody = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    /** null removes the email. Stored lower-cased. */
    email: z.email().trim().toLowerCase().max(254).nullable().optional(),
  })
  .strict()
  .refine((b) => b.name !== undefined || b.email !== undefined, { message: 'Provide name and/or email' });

export const DEVICE_PLATFORMS = ['android', 'ios', 'web'] as const;

export const registerDeviceBody = z.object({
  token: z.string().trim().min(20).max(512),
  platform: z.enum(DEVICE_PLATFORMS),
});

export const unregisterDeviceBody = z.object({ token: z.string().trim().min(20).max(512) });

export type UpdateMeBody = z.infer<typeof updateMeBody>;
