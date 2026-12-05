/**
 * Database rules added by migration 20261205000000_payment_pricing_v1 (gaps G1–G5) and the admin
 * views that depend on them. Every hand-written constraint / trigger is asserted to exist, then
 * exercised through Prisma.
 */
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { disconnectDatabase, prisma } from '../../src/db/prisma.js';
import { createAdmin, createBooking, createLibrary, createOwner, createPayment, createStudent, resetDatabase, type TestUser } from './helpers/factories.js';

const app = createApp();
let admin: TestUser;

async function setup() {
  const owner = await createOwner('approved');
  const { library, seats } = await createLibrary(owner.id, { status: 'approved', acceptsOnSite: true });
  const student = await createStudent();
  return { owner, library, seat: seats[0]!, seat2: seats[1]!, student };
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createAdmin();
});
afterAll(disconnectDatabase);

describe('hand-written objects exist', () => {
  it('has every constraint and trigger of the payment & pricing migration', async () => {
    const constraints = await prisma.$queryRaw<{ name: string }[]>`
      SELECT conname AS name FROM pg_constraint
      WHERE conrelid IN ('payments'::regclass, 'bookings'::regclass, 'library_prices'::regclass)`;
    const names = constraints.map((c) => c.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'payments_awaiting_verification_chk',
        'payments_rejected_chk',
        'payments_verified_chk',
        'payments_claimed_amount_chk',
        'payments_received_amount_chk',
        'payments_online_claim_chk',
        'payments_one_verified_per_booking',
        'payments_one_open_per_booking',
        'payments_utr_per_library',
        'bookings_extra_charge_chk',
        'bookings_amount_formula_chk',
        'bookings_resolution_flag_chk',
        'bookings_resolution_close_chk',
        'library_prices_on_site_extra_chk',
      ]),
    );
    expect(names).not.toContain('payments_paid_chk');

    const triggers = await prisma.$queryRaw<{ name: string }[]>`
      SELECT tgname AS name FROM pg_trigger WHERE tgrelid = 'payments'::regclass AND NOT tgisinternal`;
    expect(triggers.map((t) => t.name)).toContain('payments_guard_amounts');
  });
});

describe('G1 · on-site extra charge on bookings', () => {
  it('stores the extra charge separately and includes it in the payable amount', async () => {
    const { library, seat, student } = await setup();
    const booking = await createBooking({
      studentId: student.id,
      libraryId: library.id,
      seatId: seat.id,
      paymentMode: 'on_site',
      quantity: 2,
      unitPricePaise: 10_000n,
      extraChargePaise: 4_000n,
    });
    expect(booking).toMatchObject({ unitPricePaise: 10_000n, extraChargePaise: 4_000n, amountPaise: 24_000n });

    const res = await request(app).get(`/api/v1/admin/bookings/${booking.id}`).set(admin.auth).expect(200);
    expect(res.body.data).toMatchObject({ unitPricePaise: 10000, extraChargePaise: 4000, amountPaise: 24000 });
  });

  it('refuses an extra charge on an online booking', async () => {
    const { library, seat, student } = await setup();
    await expect(
      createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, paymentMode: 'online_qr', extraChargePaise: 1_000n }),
    ).rejects.toThrow(/bookings_extra_charge_chk/);
  });

  it('freezes the extra charge with the rest of the financial snapshot', async () => {
    const { library, seat, student } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, paymentMode: 'on_site', extraChargePaise: 2_000n });
    await expect(prisma.booking.update({ where: { id: booking.id }, data: { extraChargePaise: 0n } })).rejects.toThrow(/immutable/);
  });
});

describe('G2 / G3 · payment amounts and states', () => {
  it('only accepts a payment for exactly the booking amount', async () => {
    const { library, seat, student } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, status: 'pending_payment' });
    await expect(createPayment({ ...booking, amountPaise: booking.amountPaise - 1n }, 'pending')).rejects.toThrow(/does not match booking/);
  });

  it('requires a received amount for VERIFIED and never changes it afterwards', async () => {
    const { owner, library, seat, student } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, status: 'payment_submitted' });
    const payment = await createPayment(booking, 'awaiting_verification');

    await expect(
      prisma.payment.update({ where: { id: payment.id }, data: { status: 'verified', verifiedAt: new Date(), verifiedById: owner.id } }),
    ).rejects.toThrow(/payments_verified_chk/);

    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'verified', verifiedAt: new Date(), verifiedById: owner.id, receivedAmountPaise: booking.amountPaise },
    });
    await expect(prisma.payment.update({ where: { id: payment.id }, data: { receivedAmountPaise: 1n } })).rejects.toThrow(/immutable/);
    await expect(prisma.payment.update({ where: { id: payment.id }, data: { claimedAmountPaise: 1n } })).rejects.toThrow(/immutable/);
  });

  it('requires the claimed amount on an online claim', async () => {
    const { library, seat, student } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, status: 'payment_submitted' });
    await expect(
      prisma.payment.create({
        data: {
          bookingId: booking.id,
          libraryId: library.id,
          method: 'online_qr',
          amountPaise: booking.amountPaise,
          status: 'awaiting_verification',
          payerReference: 'UTR12345678',
          submittedAt: new Date(),
        },
      }),
    ).rejects.toThrow(/payments_online_claim_chk/);
  });

  it('supports the expired and cancelled states and filters by them', async () => {
    const { library, seat, seat2, student } = await setup();
    const expiredBooking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, status: 'expired' });
    const cancelledBooking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat2.id, status: 'rejected' });
    await createPayment(expiredBooking, 'expired');
    await createPayment(cancelledBooking, 'cancelled');

    const res = await request(app).get('/api/v1/admin/payments?status=expired').set(admin.auth).expect(200);
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0]).toMatchObject({ bookingId: expiredBooking.id, status: 'expired', claimedAmountPaise: null });
  });
});

describe('G4 · bookings that require resolution', () => {
  async function flaggedBooking() {
    const ctx = await setup();
    const booking = await createBooking({ studentId: ctx.student.id, libraryId: ctx.library.id, seatId: ctx.seat.id, status: 'expired' });
    await createPayment(booking, 'awaiting_verification');
    await prisma.booking.update({
      where: { id: booking.id },
      data: { resolutionRequiredAt: new Date(), resolutionReason: 'Paid after the hold expired; seat re-assigned' },
    });
    return { ...ctx, booking };
  }

  it('lists open cases for admins and counts them on the dashboard', async () => {
    const { booking, library, seat2, student } = await flaggedBooking();
    await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat2.id }); // unrelated, not flagged

    const open = await request(app).get('/api/v1/admin/bookings?needsResolution=true').set(admin.auth).expect(200);
    expect(open.body.meta.total).toBe(1);
    expect(open.body.data[0]).toMatchObject({ id: booking.id, status: 'expired', resolutionReason: expect.stringContaining('re-assigned') });

    const dashboard = await request(app).get('/api/v1/admin/dashboard').set(admin.auth).expect(200);
    expect(dashboard.body.data.attention.bookingsNeedingResolution).toBe(1);
  });

  it('closes a case only with actor, time and note together; closed cases leave the queue', async () => {
    const { booking } = await flaggedBooking();
    await expect(prisma.booking.update({ where: { id: booking.id }, data: { resolvedAt: new Date() } })).rejects.toThrow(
      /bookings_resolution_close_chk/,
    );

    await prisma.booking.update({
      where: { id: booking.id },
      data: { resolvedAt: new Date(), resolvedById: admin.id, resolutionNote: 'Owner refunded the student offline' },
    });
    const open = await request(app).get('/api/v1/admin/bookings?needsResolution=true').set(admin.auth).expect(200);
    expect(open.body.meta.total).toBe(0);
  });

  it('cannot close a booking that was never flagged', async () => {
    const { library, seat, student } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id });
    await expect(
      prisma.booking.update({ where: { id: booking.id }, data: { resolvedAt: new Date(), resolvedById: admin.id, resolutionNote: 'x' } }),
    ).rejects.toThrow(/bookings_resolution_close_chk/);
  });
});

describe('G5 · library prices: standard price + on-site extra charge', () => {
  it('keeps one row per seat type and plan, with a non-negative extra charge', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { prices: [{ bookingType: 'daily', pricePaise: 10_000n, onSiteExtraPaise: 2_000n }] });

    await expect(
      prisma.libraryPrice.create({ data: { libraryId: library.id, seatType: 'standard', bookingType: 'daily', pricePaise: 9_000n } }),
    ).rejects.toThrow(/Unique constraint|library_prices_library_id_seat_type_booking_type_key/);
    await expect(
      prisma.libraryPrice.updateMany({ where: { libraryId: library.id }, data: { onSiteExtraPaise: -1n } }),
    ).rejects.toThrow(/library_prices_on_site_extra_chk/);
  });

  it('returns the online and on-site price breakdown on the admin library view', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, {
      prices: [
        { bookingType: 'daily', pricePaise: 10_000n, onSiteExtraPaise: 2_000n },
        { bookingType: 'monthly', pricePaise: 150_000n },
      ],
    });
    const res = await request(app).get(`/api/v1/admin/libraries/${library.id}`).set(admin.auth).expect(200);
    expect(res.body.data.prices).toEqual([
      { seatType: 'standard', bookingType: 'daily', pricePaise: 10000, onSiteExtraPaise: 2000, onSitePricePaise: 12000 },
      { seatType: 'standard', bookingType: 'monthly', pricePaise: 150000, onSiteExtraPaise: 0, onSitePricePaise: 150000 },
    ]);
  });
});
