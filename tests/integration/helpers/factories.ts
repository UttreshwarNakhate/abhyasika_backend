import { randomBytes, randomUUID } from 'node:crypto';
import type { BookingStatus, OwnerStatus, LibraryStatus, PaymentStatus, PaymentMode } from '../../../src/generated/prisma/client.js';
import { prisma } from '../../../src/db/prisma.js';
import { signAccessToken } from '../../../src/shared/auth/access-token.js';
import type { RoleCode } from '../../../src/shared/auth/actor.js';

/** Every table except the seeded `roles`. TRUNCATE bypasses the row-level append-only triggers. */
export async function resetDatabase(): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE users, user_roles, otp_codes, auth_sessions, owner_profiles, device_tokens, libraries,
             library_prices, seats, seat_blocks, bookings, payments, payouts, settings, notifications, audit_logs
    RESTART IDENTITY CASCADE`);
}

let seq = 0;
const nextPhone = () => `+9198${String(Date.now() % 1_000_000).padStart(6, '0')}${String(++seq % 100).padStart(2, '0')}`;
const nextRef = () => `ABH${randomBytes(4).toString('hex').toUpperCase()}`;

export interface TestUser {
  id: string;
  phone: string;
  sessionId: string;
  token: string;
  auth: { Authorization: string };
}

export async function createUser(roles: RoleCode[] = ['student'], name = 'Test User'): Promise<TestUser> {
  const user = await prisma.user.create({ data: { phone: nextPhone(), name } });
  await prisma.userRole.createMany({ data: roles.map((roleCode) => ({ userId: user.id, roleCode })) });
  const session = await prisma.authSession.create({
    data: {
      userId: user.id,
      familyId: randomUUID(),
      refreshTokenHash: randomBytes(32).toString('hex'),
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
    },
  });
  // Access tokens reference the login (refresh-token family), not one refresh-token row.
  const token = await signAccessToken({ userId: user.id, sessionId: session.familyId });
  return { id: user.id, phone: user.phone, sessionId: session.id, token, auth: { Authorization: `Bearer ${token}` } };
}

export const createAdmin = () => createUser(['admin'], 'Admin');
export const createStudent = () => createUser(['student'], 'Student');

export async function createOwner(status: OwnerStatus = 'pending', businessName = 'Shanti Abhyasika'): Promise<TestUser> {
  const user = await createUser(['owner'], 'Owner');
  await prisma.ownerProfile.create({
    data: {
      userId: user.id,
      businessName,
      status,
      ...(status === 'rejected' && { rejectionReason: 'incomplete documents' }),
    },
  });
  return user;
}

export interface LibraryOptions {
  status?: LibraryStatus;
  seats?: number;
  seatType?: string;
  /** One row per plan; prices both channels (on-site adds onSiteExtraPaise). */
  prices?: { bookingType: 'daily' | 'monthly'; pricePaise: bigint; onSiteExtraPaise?: bigint }[];
  acceptsOnlineQr?: boolean;
  acceptsOnSite?: boolean;
  upiVpa?: string | null;
}

export async function createLibrary(ownerId: string, o: LibraryOptions = {}) {
  const status = o.status ?? 'pending';
  const library = await prisma.library.create({
    data: {
      ownerId,
      name: 'Shanti Study Centre',
      address: '12 FC Road',
      city: 'Pune',
      cityKey: 'pune',
      area: 'Shivajinagar',
      areaKey: 'shivajinagar',
      status,
      acceptsOnlineQr: o.acceptsOnlineQr ?? true,
      acceptsOnSite: o.acceptsOnSite ?? false,
      upiVpa: o.upiVpa === undefined ? 'shanti@upi' : o.upiVpa,
      ...(status === 'rejected' && { rejectionReason: 'missing photos' }),
      ...(status !== 'draft' && { submittedAt: new Date() }),
    },
  });
  const seatType = o.seatType ?? 'standard';
  const seatCount = o.seats ?? 2;
  if (seatCount > 0) {
    await prisma.seat.createMany({
      data: Array.from({ length: seatCount }, (_, i) => ({ libraryId: library.id, label: `A${i + 1}`, rowNo: 1, colNo: i + 1, seatType })),
    });
  }
  const prices = o.prices ?? [{ bookingType: 'monthly' as const, pricePaise: 150_000n }];
  if (prices.length > 0) {
    await prisma.libraryPrice.createMany({ data: prices.map((p) => ({ libraryId: library.id, seatType, ...p })) });
  }
  const seats = await prisma.seat.findMany({ where: { libraryId: library.id }, orderBy: { colNo: 'asc' } });
  return { library, seats };
}

export interface BookingOptions {
  studentId: string;
  libraryId: string;
  seatId: string;
  status?: BookingStatus;
  startDate?: string;
  quantity?: number;
  unitPricePaise?: bigint;
  /** Total on-site extra charge (on_site only). */
  extraChargePaise?: bigint;
  commissionBp?: number;
  paymentMode?: PaymentMode;
}

/** A daily booking satisfying every CHECK (period formula, amount = unit × qty + extra, commission split). */
export async function createBooking(o: BookingOptions) {
  const quantity = o.quantity ?? 1;
  const unit = o.unitPricePaise ?? 100_000n;
  const extra = o.extraChargePaise ?? 0n;
  const amount = unit * BigInt(quantity) + extra;
  const bp = o.commissionBp ?? 1000;
  const commission = (amount * BigInt(bp) + 5_000n) / 10_000n;
  const start = new Date(`${o.startDate ?? '2027-01-01'}T00:00:00.000Z`);
  const end = new Date(start.getTime() + (quantity - 1) * 86_400_000);
  const status = o.status ?? 'confirmed';

  return prisma.booking.create({
    data: {
      bookingRef: nextRef(),
      studentId: o.studentId,
      libraryId: o.libraryId,
      seatId: o.seatId,
      bookingType: 'daily',
      paymentMode: o.paymentMode ?? 'online_qr',
      quantity,
      startDate: start,
      endDate: end,
      seatType: 'standard',
      unitPricePaise: unit,
      extraChargePaise: extra,
      amountPaise: amount,
      commissionBp: bp,
      commissionPaise: commission,
      ownerAmountPaise: amount - commission,
      status,
      idempotencyKey: randomUUID(),
      ...(status === 'pending_payment' && { holdExpiresAt: new Date(Date.now() + 15 * 60_000) }),
      ...(status === 'confirmed' && { confirmedAt: new Date() }),
      createdBy: o.studentId,
    },
  });
}

/** An online-QR payment attempt in the given state (claims are submitted 2 days ago). */
export async function createPayment(booking: { id: string; libraryId: string; amountPaise: bigint }, status: PaymentStatus, verifierId?: string) {
  const claimed = status !== 'pending' && status !== 'expired';
  return prisma.payment.create({
    data: {
      bookingId: booking.id,
      libraryId: booking.libraryId,
      method: 'online_qr',
      amountPaise: booking.amountPaise,
      status,
      ...(claimed && {
        payerReference: randomBytes(6).toString('hex').toUpperCase(),
        submittedAt: new Date(Date.now() - 2 * 86_400_000),
        claimedAmountPaise: booking.amountPaise,
      }),
      ...(status === 'verified' && { verifiedAt: new Date(), verifiedById: verifierId, receivedAmountPaise: booking.amountPaise }),
      ...((status === 'rejected' || status === 'cancelled') && { rejectionReason: 'not received' }),
    },
  });
}

/** Owner with an approved library, one confirmed booking per amount (10% commission). */
export async function createOwnerWithConfirmedBookings(amountsPaise: bigint[]) {
  const owner = await createOwner('approved');
  const { library, seats } = await createLibrary(owner.id, { status: 'approved', seats: 1 });
  const student = await createStudent();
  const seat = seats[0];
  if (seat === undefined) throw new Error('seat missing');
  let day = 1;
  for (const unitPricePaise of amountsPaise) {
    await createBooking({
      studentId: student.id,
      libraryId: library.id,
      seatId: seat.id,
      unitPricePaise,
      startDate: `2027-02-${String(day++).padStart(2, '0')}`,
    });
  }
  return { owner, library, student, seat };
}
