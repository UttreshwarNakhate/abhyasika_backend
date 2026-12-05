import { describe, expect, it } from 'vitest';
import { commissionPaise, formatRupees, splitCommission, toPaise } from '../../shared/money.js';
import { quotePrice } from './pricing.rules.js';
import { paymentSettingsBody, pricePreviewQuery, replacePricesBody } from './library.vendor.schema.js';

describe('money', () => {
  it('rounds commission half-up to the paisa and always splits exactly', () => {
    expect(commissionPaise(10_000n, 1000)).toBe(1_000n);
    expect(commissionPaise(105n, 1000)).toBe(11n); // 10.5 → 11
    expect(commissionPaise(104n, 1000)).toBe(10n); // 10.4 → 10
    expect(commissionPaise(12_345n, 0)).toBe(0n);
    expect(commissionPaise(12_345n, 10_000)).toBe(12_345n);
    for (const amount of [1n, 99n, 12_345n, 9_999_999n]) {
      const { commissionPaise: c, ownerAmountPaise: o } = splitCommission(amount, 1234);
      expect(c + o).toBe(amount);
    }
  });

  it('rejects invalid rates and amounts', () => {
    expect(() => commissionPaise(100n, 10_001)).toThrow(RangeError);
    expect(() => commissionPaise(100n, 12.5)).toThrow(RangeError);
    expect(() => commissionPaise(-1n, 100)).toThrow(RangeError);
    expect(() => toPaise(1.5)).toThrow(RangeError);
    expect(() => toPaise(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    expect(toPaise(150_000)).toBe(150_000n);
  });

  it('formats rupees with Indian digit grouping', () => {
    expect(formatRupees(12_345_678n)).toBe('₹1,23,456.78');
    expect(formatRupees(5n)).toBe('₹0.05');
    expect(formatRupees(-150_000n)).toBe('-₹1,500.00');
  });
});

describe('quotePrice', () => {
  const price = { pricePaise: 10_000n, onSiteExtraPaise: 2_000n };

  it('charges the standard price online, with no extra charge', () => {
    expect(quotePrice(price, 'online_qr', 3)).toEqual({
      paymentMode: 'online_qr',
      quantity: 3,
      unitPricePaise: 10_000n,
      unitExtraChargePaise: 0n,
      baseAmountPaise: 30_000n,
      extraChargePaise: 0n,
      amountPaise: 30_000n,
    });
  });

  it('adds the extra charge per day/month on-site and keeps it separate', () => {
    expect(quotePrice(price, 'on_site', 3)).toMatchObject({
      unitPricePaise: 10_000n,
      unitExtraChargePaise: 2_000n,
      baseAmountPaise: 30_000n,
      extraChargePaise: 6_000n,
      amountPaise: 36_000n,
    });
  });

  it('allows the same price for both channels', () => {
    expect(quotePrice({ pricePaise: 150_000n, onSiteExtraPaise: 0n }, 'on_site', 1).amountPaise).toBe(150_000n);
  });

  it('refuses invalid quantities and price rows (programming errors)', () => {
    expect(() => quotePrice(price, 'online_qr', 0)).toThrow(RangeError);
    expect(() => quotePrice(price, 'online_qr', 1.5)).toThrow(RangeError);
    expect(() => quotePrice({ pricePaise: 0n, onSiteExtraPaise: 0n }, 'online_qr', 1)).toThrow(RangeError);
  });
});

describe('vendor pricing validation', () => {
  const row = { seatType: 'standard', bookingType: 'monthly', pricePaise: 150_000 };

  it('accepts a valid matrix and defaults the extra charge to 0', () => {
    const parsed = replacePricesBody.parse({ prices: [row, { ...row, bookingType: 'daily', pricePaise: 10_000, onSiteExtraPaise: 2_000 }] });
    expect(parsed.prices[0]).toMatchObject({ onSiteExtraPaise: 0 });
  });

  it('rejects zero, negative, fractional, oversized and duplicate prices', () => {
    for (const bad of [{ pricePaise: 0 }, { pricePaise: -1 }, { pricePaise: 10.5 }, { pricePaise: 10_000_001 }, { onSiteExtraPaise: -1 }]) {
      expect(replacePricesBody.safeParse({ prices: [{ ...row, ...bad }] }).success).toBe(false);
    }
    expect(replacePricesBody.safeParse({ prices: [row, { ...row, pricePaise: 1 }] }).success).toBe(false);
    expect(replacePricesBody.safeParse({ prices: [{ ...row, seatType: 'AC Room' }] }).success).toBe(false);
  });

  it('limits preview quantity per plan', () => {
    const base = { bookingType: 'monthly', paymentMode: 'on_site' };
    expect(pricePreviewQuery.safeParse({ ...base, quantity: '6' }).success).toBe(true);
    expect(pricePreviewQuery.safeParse({ ...base, quantity: '7' }).success).toBe(false);
    expect(pricePreviewQuery.safeParse({ ...base, bookingType: 'daily', quantity: '30' }).success).toBe(true);
    expect(pricePreviewQuery.parse({ ...base, quantity: '1' }).seatType).toBe('standard');
  });
});

describe('payment settings validation', () => {
  const base = { acceptsOnlineQr: true, acceptsOnSite: false, upiVpa: 'Shanti.Lib@okaxis', upiPayeeName: 'Shanti', paymentQrPath: null };

  it('normalises the UPI ID and requires a payee for online payments', () => {
    expect(paymentSettingsBody.parse(base).upiVpa).toBe('shanti.lib@okaxis');
    expect(paymentSettingsBody.safeParse({ ...base, upiVpa: null }).success).toBe(false);
    expect(paymentSettingsBody.safeParse({ ...base, upiVpa: 'not-a-vpa' }).success).toBe(false);
  });

  it('requires at least one payment mode', () => {
    expect(paymentSettingsBody.safeParse({ ...base, acceptsOnlineQr: false, acceptsOnSite: false }).success).toBe(false);
    expect(paymentSettingsBody.safeParse({ ...base, acceptsOnlineQr: false, acceptsOnSite: true, upiVpa: null }).success).toBe(true);
  });

  it('accepts only storage paths, never URLs or traversal', () => {
    const qr = (paymentQrPath: string) => paymentSettingsBody.safeParse({ ...base, upiVpa: null, paymentQrPath }).success;
    expect(qr('libraries/7d1f0c2e-3b7a-4e55-9a8f-0f6c2d1e9b10/qr.png')).toBe(true);
    expect(qr('https://evil.example/qr.png')).toBe(false);
    expect(qr('libraries/7d1f0c2e-3b7a-4e55-9a8f-0f6c2d1e9b10/../x.png')).toBe(false);
  });
});
