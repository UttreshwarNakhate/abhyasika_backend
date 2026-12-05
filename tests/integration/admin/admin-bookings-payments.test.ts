import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import {
  createAdmin,
  createBooking,
  createLibrary,
  createOwner,
  createPayment,
  createStudent,
  resetDatabase,
  type TestUser,
} from '../helpers/factories.js';

const app = createApp();
let admin: TestUser;

async function setup() {
  const owner = await createOwner('approved');
  const { library, seats } = await createLibrary(owner.id, { status: 'approved' });
  const student = await createStudent();
  return { owner, library, seat: seats[0]!, seat2: seats[1]!, student };
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createAdmin();
});
afterAll(disconnectDatabase);

describe('admin · bookings', () => {
  it('lists with filters and exposes business dates as YYYY-MM-DD', async () => {
    const { library, seat, seat2, student } = await setup();
    await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, startDate: '2027-03-01', quantity: 3 });
    await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat2.id, startDate: '2027-04-10', status: 'expired' });

    const all = await request(app).get(`/api/v1/admin/bookings?libraryId=${library.id}`).set(admin.auth);
    expect(all.body.meta.total).toBe(2);

    const march = await request(app).get('/api/v1/admin/bookings?from=2027-03-03&to=2027-03-31').set(admin.auth);
    expect(march.body.meta.total).toBe(1);
    expect(march.body.data[0]).toMatchObject({ startDate: '2027-03-01', endDate: '2027-03-03', amountPaise: 300000, status: 'confirmed' });
  });

  it('cancels a confirmed booking, frees the seat and leaves the paid payment for an offline refund', async () => {
    const { library, seat, student, owner } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, startDate: '2027-05-01' });
    await createPayment(booking, 'verified', owner.id);

    const res = await request(app).post(`/api/v1/admin/bookings/${booking.id}/cancel`).set(admin.auth).send({ reason: 'Duplicate booking' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'cancelled', cancelledById: admin.id, cancelReason: 'Duplicate booking' });
    expect(res.body.data.payments[0].status).toBe('verified');

    // The exclusion constraint no longer counts the cancelled booking: the same seat/date is bookable.
    const other = await createStudent();
    await expect(createBooking({ studentId: other.id, libraryId: library.id, seatId: seat.id, startDate: '2027-05-01' })).resolves.toBeDefined();

    const ownerNote = await prisma.notification.findFirstOrThrow({ where: { userId: owner.id, type: 'booking_cancelled' } });
    expect(ownerNote.data).toMatchObject({ refundRequired: true });
  });

  it('cancels in-flight payment attempts when cancelling a submitted booking', async () => {
    const { library, seat, student } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, status: 'payment_submitted' });
    const payment = await createPayment(booking, 'awaiting_verification');
    await request(app).post(`/api/v1/admin/bookings/${booking.id}/cancel`).set(admin.auth).send({ reason: 'Fraudulent UTR' }).expect(200);
    const after = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(after).toMatchObject({ status: 'cancelled', updatedBy: admin.id });
    expect(after.rejectionReason).toContain('Fraudulent UTR');
  });

  it('refuses to cancel a terminal booking', async () => {
    const { library, seat, student } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, status: 'expired' });
    const res = await request(app).post(`/api/v1/admin/bookings/${booking.id}/cancel`).set(admin.auth).send({ reason: 'test' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('INVALID_STATUS_TRANSITION');
  });
});

describe('admin · payments', () => {
  it('finds UTRs awaiting verification beyond the SLA', async () => {
    const { library, seat, seat2, student } = await setup();
    const stale = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, status: 'payment_submitted' });
    await createPayment(stale, 'awaiting_verification'); // factory submits 2 days ago; default SLA is 24h
    const fresh = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat2.id, status: 'payment_submitted' });
    const freshPayment = await createPayment(fresh, 'awaiting_verification');
    await prisma.payment.update({ where: { id: freshPayment.id }, data: { submittedAt: new Date() } });

    const res = await request(app).get('/api/v1/admin/payments?overdue=true').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0].bookingId).toBe(stale.id);
  });

  it('returns payment details with booking and student', async () => {
    const { library, seat, student, owner } = await setup();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id });
    const payment = await createPayment(booking, 'verified', owner.id);
    const res = await request(app).get(`/api/v1/admin/payments/${payment.id}`).set(admin.auth);
    expect(res.body.data).toMatchObject({
      id: payment.id,
      status: 'verified',
      claimedAmountPaise: 100000,
      receivedAmountPaise: 100000,
      booking: { bookingRef: booking.bookingRef },
    });
  });
});
