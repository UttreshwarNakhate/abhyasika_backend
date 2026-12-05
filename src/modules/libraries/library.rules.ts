import type { BookingType, PaymentMode } from '../../generated/prisma/client.js';

export interface LibraryReadinessFacts {
  acceptsOnlineQr: boolean;
  acceptsOnSite: boolean;
  upiVpa: string | null;
  paymentQrPath: string | null;
  /** Distinct seat types of active seats. */
  activeSeatTypes: readonly string[];
  prices: readonly { seatType: string; bookingType: BookingType; paymentMode: PaymentMode }[];
}

export interface ReadinessProblem {
  code: 'NO_ACTIVE_SEATS' | 'NO_PAYMENT_MODE' | 'NO_ONLINE_PAYEE' | 'MISSING_PRICE';
  message: string;
  seatType?: string;
  paymentMode?: PaymentMode;
}

/**
 * Everything that must be true before a library can go live. Returns all problems at once so
 * the owner can fix them in one pass. Shared by admin approval and owner submission.
 */
export function findReadinessProblems(f: LibraryReadinessFacts): ReadinessProblem[] {
  const problems: ReadinessProblem[] = [];

  if (f.activeSeatTypes.length === 0) {
    problems.push({ code: 'NO_ACTIVE_SEATS', message: 'The library has no active seats' });
  }

  const modes: PaymentMode[] = [];
  if (f.acceptsOnlineQr) modes.push('online_qr');
  if (f.acceptsOnSite) modes.push('on_site');
  if (modes.length === 0) {
    problems.push({ code: 'NO_PAYMENT_MODE', message: 'At least one payment mode must be accepted' });
  }

  if (f.acceptsOnlineQr && f.upiVpa === null && f.paymentQrPath === null) {
    problems.push({ code: 'NO_ONLINE_PAYEE', message: 'Online QR payments need a UPI ID or a QR image' });
  }

  // Every active seat type must be bookable (daily or monthly) in every accepted payment mode.
  for (const seatType of f.activeSeatTypes) {
    for (const paymentMode of modes) {
      if (!f.prices.some((p) => p.seatType === seatType && p.paymentMode === paymentMode)) {
        problems.push({
          code: 'MISSING_PRICE',
          message: `No ${paymentMode} price for seat type '${seatType}'`,
          seatType,
          paymentMode,
        });
      }
    }
  }

  return problems;
}
