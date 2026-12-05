import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { assertUtcSession, disconnectDatabase, prisma } from '../../src/db/prisma.js';
import { createBooking, createLibrary, createOwner, createStudent, resetDatabase } from './helpers/factories.js';

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

describe('database session time zone', () => {
  it('runs every session in UTC (migration 20261206000000_database_timezone_utc)', async () => {
    expect(await assertUtcSession()).toMatch(/UTC/);
  });

  it('stores application timestamps as the same instant the database sees', async () => {
    const owner = await createOwner('approved');
    const { library, seats } = await createLibrary(owner.id, { status: 'approved' });
    const student = await createStudent();
    const hold = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seats[0]!.id, status: 'pending_payment' });

    // The factory sets hold_expires_at = now + 15 minutes; the database must agree it is ~15 minutes away.
    const [row] = await prisma.$queryRaw<{ minutes: number; live: boolean }[]>`
      SELECT extract(epoch FROM hold_expires_at - now())::float / 60 AS minutes, hold_expires_at > now() AS live
      FROM bookings WHERE id = ${hold.id}::uuid`;
    expect(row?.live).toBe(true);
    expect(row?.minutes).toBeGreaterThan(14);
    expect(row?.minutes).toBeLessThan(16);

    // And a database default (created_at = now()) reads back as the current instant.
    const read = await prisma.booking.findUniqueOrThrow({ where: { id: hold.id }, select: { createdAt: true } });
    expect(Math.abs(read.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
  });
});
