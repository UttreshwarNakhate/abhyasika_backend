/**
 * Money helpers. Amounts are integer paise held as `bigint`; rates are integer basis points
 * (1000 bp = 10.00%). No floating-point arithmetic touches an amount.
 */

export const BASIS_POINTS = 10_000n;

/** Converts a validated JSON integer (paise) to bigint. Throws on anything that is not a safe integer. */
export function toPaise(value: number): bigint {
  if (!Number.isSafeInteger(value)) throw new RangeError(`Not a safe integer amount of paise: ${value}`);
  return BigInt(value);
}

/** Commission rounded half-up to the nearest paisa [PCC B14]. */
export function commissionPaise(amountPaise: bigint, commissionBp: number): bigint {
  if (amountPaise < 0n) throw new RangeError('Amount must not be negative');
  if (!Number.isInteger(commissionBp) || commissionBp < 0 || commissionBp > 10_000) {
    throw new RangeError(`Commission must be 0-10000 basis points, got ${commissionBp}`);
  }
  return (amountPaise * BigInt(commissionBp) + BASIS_POINTS / 2n) / BASIS_POINTS;
}

/** Splits an amount into platform commission and owner share; the parts always add up exactly. */
export function splitCommission(amountPaise: bigint, commissionBp: number): { commissionPaise: bigint; ownerAmountPaise: bigint } {
  const commission = commissionPaise(amountPaise, commissionBp);
  return { commissionPaise: commission, ownerAmountPaise: amountPaise - commission };
}

/** ₹1,234.50 style label for notifications and messages (never used for arithmetic). */
export function formatRupees(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = (abs / 100n).toLocaleString('en-IN');
  const fraction = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}₹${rupees}.${fraction}`;
}
