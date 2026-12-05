import { describe, expect, it } from 'vitest';
import { AppError } from '../shared/errors/app-error.js';
import { assertTransition } from '../shared/domain/status-transition.js';
import { assertOutstandingStaysNonNegative } from './finance/finance.rules.js';
import { recordSettlementBody } from './finance/finance.schema.js';
import { findReadinessProblems, type LibraryReadinessFacts } from './libraries/library.rules.js';
import { LIBRARY_TRANSITIONS } from './libraries/library.service.js';
import { OWNER_TRANSITIONS } from './owners/owner.service.js';
import { DEFAULT_SETTINGS } from './settings/settings.definitions.js';
import { updateSettingsBody } from './settings/settings.schema.js';

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof AppError ? err.code : 'NOT_APP_ERROR';
  }
  return undefined;
}

describe('status transitions', () => {
  it('allows only the declared source states', () => {
    expect(codeOf(() => assertTransition('pending', OWNER_TRANSITIONS.approve, 'approve owner'))).toBeUndefined();
    expect(codeOf(() => assertTransition('approved', OWNER_TRANSITIONS.approve, 'approve owner'))).toBe('INVALID_STATUS_TRANSITION');
    expect(codeOf(() => assertTransition('rejected', OWNER_TRANSITIONS.suspend, 'suspend owner'))).toBe('INVALID_STATUS_TRANSITION');
    expect(codeOf(() => assertTransition('draft', LIBRARY_TRANSITIONS.approve, 'approve library'))).toBe('INVALID_STATUS_TRANSITION');
    expect(codeOf(() => assertTransition('suspended', LIBRARY_TRANSITIONS.reinstate, 'reinstate'))).toBeUndefined();
  });

  it('reports current and allowed states', () => {
    try {
      assertTransition('approved', OWNER_TRANSITIONS.reject, 'reject owner');
    } catch (err) {
      expect((err as AppError).details).toEqual({ current: 'approved', allowedFrom: ['pending'], to: 'rejected' });
    }
  });
});

describe('library readiness', () => {
  const ready: LibraryReadinessFacts = {
    acceptsOnlineQr: true,
    acceptsOnSite: true,
    upiVpa: 'owner@upi',
    paymentQrPath: null,
    activeSeatTypes: ['standard', 'ac'],
    prices: [
      { seatType: 'standard', bookingType: 'monthly', paymentMode: 'online_qr' },
      { seatType: 'standard', bookingType: 'monthly', paymentMode: 'on_site' },
      { seatType: 'ac', bookingType: 'daily', paymentMode: 'online_qr' },
      { seatType: 'ac', bookingType: 'monthly', paymentMode: 'on_site' },
    ],
  };

  it('accepts a complete library', () => {
    expect(findReadinessProblems(ready)).toEqual([]);
  });

  it('reports every problem at once', () => {
    const problems = findReadinessProblems({
      ...ready,
      upiVpa: null,
      prices: ready.prices.filter((p) => !(p.seatType === 'ac' && p.paymentMode === 'on_site')),
    });
    expect(problems.map((p) => p.code).sort()).toEqual(['MISSING_PRICE', 'NO_ONLINE_PAYEE']);
    expect(problems.find((p) => p.code === 'MISSING_PRICE')).toMatchObject({ seatType: 'ac', paymentMode: 'on_site' });
  });

  it('requires seats and at least one payment mode', () => {
    const codes = findReadinessProblems({ ...ready, activeSeatTypes: [], acceptsOnlineQr: false, acceptsOnSite: false }).map((p) => p.code);
    expect(codes).toEqual(['NO_ACTIVE_SEATS', 'NO_PAYMENT_MODE']);
  });

  it('ignores prices for modes the library does not accept', () => {
    const onlineOnly = { ...ready, acceptsOnSite: false, prices: ready.prices.filter((p) => p.paymentMode === 'online_qr') };
    expect(findReadinessProblems(onlineOnly)).toEqual([]);
  });
});

describe('settlement rules', () => {
  it('rejects any entry that makes the outstanding balance negative', () => {
    expect(codeOf(() => assertOutstandingStaysNonNegative({ outstandingPaise: 10_000n }, 10_000n))).toBeUndefined();
    expect(codeOf(() => assertOutstandingStaysNonNegative({ outstandingPaise: 10_000n }, 10_001n))).toBe('SETTLEMENT_EXCEEDS_OUTSTANDING');
    // A negative adjustment (debit) or reversal of a payment increases outstanding: always allowed.
    expect(codeOf(() => assertOutstandingStaysNonNegative({ outstandingPaise: 0n }, -5_000n))).toBeUndefined();
  });

  it('validates settlement bodies per entry type', () => {
    const owner = '11111111-1111-4111-8111-111111111111';
    expect(recordSettlementBody.safeParse({ entryType: 'payment', ownerId: owner, amountPaise: 500, paidOn: '2027-01-05', method: 'upi' }).success).toBe(true);
    expect(recordSettlementBody.safeParse({ entryType: 'payment', ownerId: owner, amountPaise: -500, paidOn: '2027-01-05', method: 'upi' }).success).toBe(false);
    expect(recordSettlementBody.safeParse({ entryType: 'payment', ownerId: owner, amountPaise: 12.5, paidOn: '2027-01-05', method: 'upi' }).success).toBe(false);
    expect(recordSettlementBody.safeParse({ entryType: 'adjustment', ownerId: owner, amountPaise: -500 }).success).toBe(false); // note required
    expect(recordSettlementBody.safeParse({ entryType: 'adjustment', ownerId: owner, amountPaise: 0, note: 'waiver' }).success).toBe(false);
    expect(recordSettlementBody.safeParse({ entryType: 'reversal', ownerId: owner, amountPaise: 5 }).success).toBe(false);
  });
});

describe('settings', () => {
  it('never assumes a commission rate', () => {
    expect(DEFAULT_SETTINGS.commissionBp).toBeNull();
  });

  it('requires a reason and at least one known setting', () => {
    expect(updateSettingsBody.safeParse({ commissionBp: 1000, reason: 'launch rate' }).success).toBe(true);
    expect(updateSettingsBody.safeParse({ reason: 'nothing' }).success).toBe(false);
    expect(updateSettingsBody.safeParse({ commissionBp: 1000 }).success).toBe(false);
    expect(updateSettingsBody.safeParse({ commissionBp: 10_001, reason: 'too high' }).success).toBe(false);
    expect(updateSettingsBody.safeParse({ unknownSetting: 1, reason: 'typo' }).success).toBe(false);
  });
});
