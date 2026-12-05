import { z } from 'zod';
import { SETTING_DEFINITIONS } from './settings.definitions.js';

const d = SETTING_DEFINITIONS;

export const updateSettingsBody = z
  .object({
    commissionBp: d.commissionBp.schema.optional(),
    onlineHoldMinutes: d.onlineHoldMinutes.schema.optional(),
    onsiteHoldHours: d.onsiteHoldHours.schema.optional(),
    verificationSlaHours: d.verificationSlaHours.schema.optional(),
    maxAdvanceDays: d.maxAdvanceDays.schema.optional(),
    /** Why the change is made (stored in the audit log). */
    reason: z.string().trim().min(3).max(500),
  })
  .strict()
  .refine((body) => Object.keys(body).some((k) => k !== 'reason'), {
    message: 'At least one setting must be provided',
  });

export type UpdateSettingsBody = z.infer<typeof updateSettingsBody>;
