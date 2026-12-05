import { z } from 'zod';

/**
 * Platform settings. API field (camelCase) → settings.key (snake_case), with validation and
 * default. Defaults marked [PCC] are Phase 0 MVP defaults pending client confirmation.
 * commissionBp has NO default: the platform never charges a commission nobody configured.
 */
export const SETTING_DEFINITIONS = {
  commissionBp: {
    key: 'commission_bp',
    schema: z.number().int().min(0).max(10_000).nullable(),
    default: null,
    description: 'Platform commission in basis points (1000 = 10.00%). Null = not configured [PCC B12]',
  },
  onlineHoldMinutes: {
    key: 'online_hold_minutes',
    schema: z.number().int().min(5).max(60),
    default: 15,
    description: 'Minutes a seat is held for an online-QR payment [PCC B7]',
  },
  onsiteHoldHours: {
    key: 'onsite_hold_hours',
    schema: z.number().int().min(1).max(72),
    default: 24,
    description: 'Hours a seat is held for pay-at-library bookings [PCC B9]',
  },
  verificationSlaHours: {
    key: 'verification_sla_hours',
    schema: z.number().int().min(1).max(168),
    default: 24,
    description: 'Hours after which an unverified UTR is flagged to admin [PCC B8]',
  },
  maxAdvanceDays: {
    key: 'max_advance_days',
    schema: z.number().int().min(0).max(90),
    default: 30,
    description: 'How far ahead a booking may start [PCC B3]',
  },
} as const;

export type SettingName = keyof typeof SETTING_DEFINITIONS;
export type Settings = { [K in SettingName]: z.infer<(typeof SETTING_DEFINITIONS)[K]['schema']> };

export const SETTING_NAMES = Object.keys(SETTING_DEFINITIONS) as SettingName[];

export const DEFAULT_SETTINGS: Settings = Object.fromEntries(
  SETTING_NAMES.map((name) => [name, SETTING_DEFINITIONS[name].default]),
) as Settings;
