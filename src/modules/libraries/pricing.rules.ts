import type { BookingType, PaymentMode } from '../../generated/prisma/client.js';

/**
 * Pricing rules (decisions: docs/database-schema.md §8). Pure functions shared by the owner
 * price preview and, in Phase 5, the booking engine's frozen price snapshot, so a preview and a
 * real booking can never disagree.
 */

/** Upper bound for one day/month of one seat: ₹1,00,000. Guards against typos and overflow. */
export const MAX_UNIT_PRICE_PAISE = 10_000_000;

/** [PCC B2] Days per daily booking / months per monthly booking. */
export const MAX_QUANTITY: Readonly<Record<BookingType, number>> = { daily: 30, monthly: 6 };

/** Seat type slug; must match seats.seat_type and library_prices.seat_type (DB CHECK). */
export const SEAT_TYPE_PATTERN = /^[a-z0-9_]{1,30}$/;

export interface PriceRow {
  pricePaise: bigint;
  onSiteExtraPaise: bigint;
}

export interface PriceQuote {
  paymentMode: PaymentMode;
  quantity: number;
  /** Standard (online) price per day/month. */
  unitPricePaise: bigint;
  /** On-site extra per day/month; 0 for online payments. */
  unitExtraChargePaise: bigint;
  /** unitPricePaise × quantity */
  baseAmountPaise: bigint;
  /** Total extra charge (bookings.extra_charge_paise). */
  extraChargePaise: bigint;
  /** Final payable = base + extra (bookings.amount_paise). */
  amountPaise: bigint;
}

/**
 * Server-side price for a booking. Online (vendor QR) pays the standard price; on-site pays the
 * standard price plus the fixed extra charge for every day/month [PCC G5: per unit, not per booking].
 */
export function quotePrice(price: PriceRow, paymentMode: PaymentMode, quantity: number): PriceQuote {
  if (!Number.isInteger(quantity) || quantity < 1) throw new RangeError(`Quantity must be a positive integer, got ${quantity}`);
  if (price.pricePaise <= 0n || price.onSiteExtraPaise < 0n) throw new RangeError('Invalid price row');

  const qty = BigInt(quantity);
  const unitExtraChargePaise = paymentMode === 'on_site' ? price.onSiteExtraPaise : 0n;
  const baseAmountPaise = price.pricePaise * qty;
  const extraChargePaise = unitExtraChargePaise * qty;

  return {
    paymentMode,
    quantity,
    unitPricePaise: price.pricePaise,
    unitExtraChargePaise,
    baseAmountPaise,
    extraChargePaise,
    amountPaise: baseAmountPaise + extraChargePaise,
  };
}
