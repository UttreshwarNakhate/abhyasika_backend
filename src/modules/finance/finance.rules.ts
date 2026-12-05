import { AppError } from '../../shared/errors/app-error.js';

/**
 * V1 money model (vendor QR / on-site): the owner collects 100% of every booking, so the
 * platform's commission is a receivable from the owner.
 *
 *   commissionAccrued = Σ commission_paise of confirmed bookings   [PCC: admin-cancelled excluded]
 *   settled           = Σ payouts(owner_to_platform) — payments, ± adjustments, reversals (negated)
 *   outstanding       = commissionAccrued − settled
 */
export interface OwnerBalance {
  confirmedBookings: number;
  grossPaise: bigint;
  commissionAccruedPaise: bigint;
  ownerNetPaise: bigint;
  settledPaise: bigint;
  outstandingPaise: bigint;
}

/**
 * Any ledger entry (payment, adjustment, reversal) must leave the outstanding balance >= 0.
 * This is what prevents partial or repeated settlements from overstating what the owner paid.
 */
export function assertOutstandingStaysNonNegative(balance: Pick<OwnerBalance, 'outstandingPaise'>, entryAmountPaise: bigint): void {
  const after = balance.outstandingPaise - entryAmountPaise;
  if (after < 0n) {
    throw new AppError('SETTLEMENT_EXCEEDS_OUTSTANDING', {
      details: { outstandingPaise: Number(balance.outstandingPaise), entryAmountPaise: Number(entryAmountPaise), outstandingAfterPaise: Number(after) },
    });
  }
}
