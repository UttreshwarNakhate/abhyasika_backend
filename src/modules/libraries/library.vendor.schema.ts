import { z } from 'zod';
import { paiseSchema } from '../../shared/utils/format.js';
import { phoneSchema } from '../../shared/validators/phone.js';
import { MAX_QUANTITY, MAX_UNIT_PRICE_PAISE, SEAT_TYPE_PATTERN } from './pricing.rules.js';

/**
 * Request schemas for the owner (vendor) library surface. Bodies are strict: unknown fields such
 * as `status` or `ownerId` are rejected instead of silently ignored (no mass assignment).
 */

const BOOKING_TYPES = ['daily', 'monthly'] as const;
const PAYMENT_MODES = ['online_qr', 'on_site'] as const;

const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:MM (24-hour, Asia/Kolkata)');
const optionalText = (max: number) => z.string().trim().min(1).max(max).nullable().optional();

const libraryFields = {
  name: z.string().trim().min(2).max(150),
  description: optionalText(2000),
  address: z.string().trim().min(5).max(300),
  city: z.string().trim().min(2).max(100),
  area: z.string().trim().min(2).max(100).nullable().optional(),
  pincode: z.string().regex(/^[1-9][0-9]{5}$/, 'must be a 6-digit Indian PIN code').nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  /** Local wall-clock time; send openingTime and closingTime together. [PCC B24] */
  openingTime: timeOfDay.nullable().optional(),
  closingTime: timeOfDay.nullable().optional(),
  /** 0 = Sunday … 6 = Saturday. */
  closedWeekdays: z
    .array(z.number().int().min(0).max(6))
    .max(7)
    .refine((days) => new Set(days).size === days.length, 'must not repeat a weekday')
    .optional(),
  facilities: z
    .array(z.string().trim().min(1).max(50))
    .max(30)
    .refine((items) => new Set(items.map((i) => i.toLowerCase())).size === items.length, 'must not repeat a facility')
    .optional(),
  rules: optionalText(2000),
  contactPhone: phoneSchema.nullable().optional(),
};

type PairInput = Partial<Record<'latitude' | 'longitude' | 'openingTime' | 'closingTime', unknown>>;

/** Coordinates and opening hours are only meaningful as pairs (DB CHECKs enforce the same). */
function pairsTogether(body: PairInput, ctx: z.RefinementCtx): void {
  const pairs = [
    ['latitude', 'longitude'],
    ['openingTime', 'closingTime'],
  ] as const;
  for (const [a, b] of pairs) {
    const aState = body[a] === undefined ? 'absent' : body[a] === null ? 'null' : 'set';
    const bState = body[b] === undefined ? 'absent' : body[b] === null ? 'null' : 'set';
    if (aState !== bState) ctx.addIssue({ code: 'custom', path: [b], message: `${a} and ${b} must be sent together (both values or both null)` });
  }
}

export const createLibraryBody = z.object(libraryFields).strict().superRefine(pairsTogether);

export const updateLibraryBody = z
  .object({
    ...libraryFields,
    name: libraryFields.name.optional(),
    address: libraryFields.address.optional(),
    city: libraryFields.city.optional(),
  })
  .strict()
  .superRefine(pairsTogether)
  .refine((body) => Object.keys(body).length > 0, { message: 'Provide at least one field to update' });

export type CreateLibraryBody = z.infer<typeof createLibraryBody>;
export type UpdateLibraryBody = z.infer<typeof updateLibraryBody>;

// ── Pricing ────────────────────────────────────────────────────────────────────

const priceAmount = paiseSchema.positive().max(MAX_UNIT_PRICE_PAISE);

export const priceRowBody = z
  .object({
    seatType: z.string().trim().regex(SEAT_TYPE_PATTERN, 'must be a lower-case slug (a-z, 0-9, _), e.g. standard or ac'),
    bookingType: z.enum(BOOKING_TYPES),
    /** Standard price per day (daily) or per month (monthly), in paise. Also the online-payment price. */
    pricePaise: priceAmount,
    /** Fixed extra charge per day/month for pay-at-library bookings, in paise. 0 = same price. */
    onSiteExtraPaise: paiseSchema.min(0).max(MAX_UNIT_PRICE_PAISE).default(0),
  })
  .strict();

/** Full replacement of the price matrix. Rows not sent are removed. */
export const replacePricesBody = z
  .object({
    prices: z
      .array(priceRowBody)
      .max(40)
      .refine((rows) => new Set(rows.map((r) => `${r.seatType}:${r.bookingType}`)).size === rows.length, {
        message: 'Each seat type and plan may appear only once',
      }),
  })
  .strict();

export type ReplacePricesBody = z.infer<typeof replacePricesBody>;

export const pricePreviewQuery = z
  .object({
    seatType: z.string().trim().regex(SEAT_TYPE_PATTERN).default('standard'),
    bookingType: z.enum(BOOKING_TYPES),
    paymentMode: z.enum(PAYMENT_MODES),
    /** Days (daily) or months (monthly). [PCC B2] daily 1-30, monthly 1-6. */
    quantity: z.coerce.number().int().min(1).default(1),
  })
  .superRefine((q, ctx) => {
    if (q.quantity > MAX_QUANTITY[q.bookingType]) {
      ctx.addIssue({ code: 'custom', path: ['quantity'], message: `must be at most ${MAX_QUANTITY[q.bookingType]} for ${q.bookingType} bookings` });
    }
  });

export type PricePreviewQuery = z.infer<typeof pricePreviewQuery>;

// ── Payment settings (vendor business QR) ──────────────────────────────────────

/** UPI Virtual Payment Address, e.g. shanti.library@okaxis (stored lower-case). */
const upiVpa = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$/, 'must be a UPI ID such as name@bank');

/**
 * Storage object path of the QR image, never a URL: libraries/<libraryId>/<file>. The service
 * also checks that <libraryId> is the caller's own library. Upload flow pending [PCC C10].
 */
const qrPath = z
  .string()
  .trim()
  .regex(/^libraries\/[0-9a-f-]{36}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/, 'must be a storage path: libraries/<libraryId>/<file>');

export const paymentSettingsBody = z
  .object({
    acceptsOnlineQr: z.boolean(),
    acceptsOnSite: z.boolean(),
    upiVpa: upiVpa.nullable(),
    upiPayeeName: z.string().trim().min(2).max(100).nullable(),
    paymentQrPath: qrPath.nullable(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (!b.acceptsOnlineQr && !b.acceptsOnSite) {
      ctx.addIssue({ code: 'custom', path: ['acceptsOnSite'], message: 'At least one payment mode must be enabled' });
    }
    if (b.acceptsOnlineQr && b.upiVpa === null && b.paymentQrPath === null) {
      ctx.addIssue({ code: 'custom', path: ['upiVpa'], message: 'Online QR payments need a UPI ID or a QR image' });
    }
  });

export type PaymentSettingsBody = z.infer<typeof paymentSettingsBody>;
