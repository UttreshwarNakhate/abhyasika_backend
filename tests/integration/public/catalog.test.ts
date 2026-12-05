import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { addDays, todayLocal } from '../../../src/shared/dates.js';
import { createBooking, createLibrary, createOwner, createStudent, resetDatabase, type LibraryOptions } from '../helpers/factories.js';

const app = createApp();
const API = '/api/v1';

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

const inDays = (n: number) => addDays(todayLocal(), n);
const day = (n: number) => new Date(`${inDays(n)}T00:00:00.000Z`);

async function publicLibrary(o: LibraryOptions & { name?: string; city?: string; area?: string | null; ownerStatus?: 'approved' | 'suspended' } = {}) {
  const owner = await createOwner(o.ownerStatus ?? 'approved');
  const { library, seats } = await createLibrary(owner.id, { status: 'approved', ...o });
  const city = o.city ?? 'Pune';
  const area = o.area === undefined ? 'Shivajinagar' : o.area;
  const updated = await prisma.library.update({
    where: { id: library.id },
    data: {
      name: o.name ?? library.name,
      city,
      cityKey: city.toLowerCase(),
      area,
      areaKey: area === null ? null : area.toLowerCase(),
      upiPayeeName: 'Secret Payee',
      paymentQrPath: `libraries/${library.id}/qr.png`,
    },
  });
  return { owner, library: updated, seats };
}

describe('library search', () => {
  it('lists only approved, accepting libraries of approved owners', async () => {
    const visible = await publicLibrary({ name: 'Alpha Study Hall' });
    await publicLibrary({ name: 'Paused Hall' }).then(({ library }) => prisma.library.update({ where: { id: library.id }, data: { isAcceptingBookings: false } }));
    await publicLibrary({ name: 'Suspended Owner Hall', ownerStatus: 'suspended' });
    for (const status of ['draft', 'pending', 'rejected', 'suspended'] as const) {
      const owner = await createOwner('approved');
      await createLibrary(owner.id, { status });
    }

    const res = await request(app).get(`${API}/libraries`);
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(res.body.data).toEqual([
      expect.objectContaining({
        id: visible.library.id,
        name: 'Alpha Study Hall',
        city: 'Pune',
        activeSeats: 2,
        seatTypes: ['standard'],
        fromPricePaise: { daily: null, monthly: 150000 },
        acceptsOnlineQr: true,
      }),
    ]);
  });

  it('filters by city, area and name, case- and space-insensitively', async () => {
    await publicLibrary({ name: 'Alpha Study Hall', city: 'Pune', area: 'Kothrud' });
    await publicLibrary({ name: 'Beta Reading Room', city: 'Pune', area: 'Baner' });
    await publicLibrary({ name: 'Gamma Library', city: 'Nashik', area: null });

    const names = async (qs: string) => ((await request(app).get(`${API}/libraries?${qs}`)).body.data as { name: string }[]).map((l) => l.name);
    expect(await names('city=%20PUNE%20')).toEqual(['Alpha Study Hall', 'Beta Reading Room']);
    expect(await names('city=pune&area=baner')).toEqual(['Beta Reading Room']);
    expect(await names('q=gamma')).toEqual(['Gamma Library']);
    expect(await names('q=kothrud')).toEqual(['Alpha Study Hall']);
    expect(await names('limit=1&page=2')).toEqual(['Beta Reading Room']);
  });

  it('never exposes payment details or owner data', async () => {
    const { library } = await publicLibrary();
    const bodies = [
      (await request(app).get(`${API}/libraries`)).text,
      (await request(app).get(`${API}/libraries/${library.id}`)).text,
      (await request(app).get(`${API}/libraries/${library.id}/availability?bookingType=monthly&startDate=${inDays(1)}`)).text,
    ];
    for (const text of bodies) {
      for (const secret of ['shanti@upi', 'Secret Payee', 'qr.png', 'upiVpa', 'paymentQrPath', 'ownerId', 'businessName', 'reviewedBy']) {
        expect(text).not.toContain(secret);
      }
    }
  });
});

describe('library details', () => {
  it('shows an approved library with seat types and prices', async () => {
    const { library } = await publicLibrary({
      acceptsOnSite: true,
      prices: [
        { bookingType: 'daily', pricePaise: 10_000n, onSiteExtraPaise: 2_000n },
        { bookingType: 'monthly', pricePaise: 150_000n },
      ],
    });
    const res = await request(app).get(`${API}/libraries/${library.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: library.id,
      isAcceptingBookings: true,
      acceptsOnSite: true,
      seatTypes: [
        {
          seatType: 'standard',
          activeSeats: 2,
          prices: {
            daily: { pricePaise: 10000, onSiteExtraPaise: 2000, onSitePricePaise: 12000 },
            monthly: { pricePaise: 150000, onSiteExtraPaise: 0, onSitePricePaise: 150000 },
          },
        },
      ],
    });
  });

  it('is 404 unless approved, but still shown while paused', async () => {
    const owner = await createOwner('approved');
    const { library: draft } = await createLibrary(owner.id, { status: 'draft' });
    await request(app).get(`${API}/libraries/${draft.id}`).expect(404);
    await request(app).get(`${API}/libraries/00000000-0000-4000-8000-000000000000`).expect(404);

    const { library } = await publicLibrary();
    await prisma.library.update({ where: { id: library.id }, data: { isAcceptingBookings: false } });
    const paused = await request(app).get(`${API}/libraries/${library.id}`).expect(200);
    expect(paused.body.data.isAcceptingBookings).toBe(false);
    const avail = await request(app).get(`${API}/libraries/${library.id}/availability?bookingType=monthly&startDate=${inDays(1)}`);
    expect(avail.status).toBe(409);
    expect(avail.body.error.code).toBe('LIBRARY_NOT_ACCEPTING_BOOKINGS');
  });
});

describe('availability', () => {
  it('excludes blocked, booked and held seats but frees expired holds and dead bookings', async () => {
    const { library } = await publicLibrary({ seats: 8, prices: [{ bookingType: 'daily', pricePaise: 10_000n }] });
    const seats = await prisma.seat.findMany({ where: { libraryId: library.id }, orderBy: { colNo: 'asc' } });
    const s = (i: number) => seats[i]!.id;
    const students = await Promise.all(Array.from({ length: 4 }, () => createStudent()));
    const book = (seat: number, status: 'confirmed' | 'payment_submitted' | 'pending_payment' | 'rejected', start: number, studentIdx = 0, quantity = 1) =>
      createBooking({ studentId: students[studentIdx]!.id, libraryId: library.id, seatId: s(seat), startDate: inDays(start), quantity, status });

    // Period under test: days 5..7 (daily × 3).
    await book(0, 'confirmed', 6); //                         A1 booked
    await book(1, 'payment_submitted', 3, 0, 3); //           A2 booked (days 3..5 overlap)
    await book(2, 'pending_payment', 7, 1); //                A3 held
    const expired = await book(3, 'pending_payment', 5, 2); // A4 hold expired → free
    await prisma.booking.update({ where: { id: expired.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    await book(4, 'rejected', 5); //                          A5 rejected → free
    await book(5, 'confirmed', 8); //                         A6 outside the period → free
    await prisma.seatBlock.create({ data: { seatId: s(6), startDate: day(7), endDate: day(9), createdBy: students[0]!.id } }); // A7 blocked
    await prisma.seatBlock.create({
      data: { seatId: s(7), startDate: day(5), endDate: day(5), createdBy: students[0]!.id, removedAt: new Date(), removedById: students[0]!.id },
    }); //                                                    A8 removed block → free

    const res = await request(app).get(`${API}/libraries/${library.id}/availability?bookingType=daily&startDate=${inDays(5)}&quantity=3`);
    expect(res.status).toBe(200);
    expect(res.body.data.period).toEqual({ startDate: inDays(5), endDate: inDays(7), days: 3 });
    const available = Object.fromEntries((res.body.data.seats as { label: string; available: boolean }[]).map((x) => [x.label, x.available]));
    expect(available).toEqual({ A1: false, A2: false, A3: false, A4: true, A5: true, A6: true, A7: false, A8: true });
    expect(res.body.data.summary).toEqual({ totalSeats: 8, availableSeats: 4 });
  });

  it('prices each seat type per accepted payment mode and marks unpriced seat types unavailable', async () => {
    const { library } = await publicLibrary({
      acceptsOnSite: true,
      prices: [{ bookingType: 'monthly', pricePaise: 150_000n, onSiteExtraPaise: 10_000n }],
    });
    await prisma.seat.create({ data: { libraryId: library.id, label: 'B1', rowNo: 2, colNo: 1, seatType: 'ac' } });
    await prisma.seat.create({ data: { libraryId: library.id, label: 'B2', rowNo: 2, colNo: 2, status: 'inactive' } });

    const res = await request(app).get(`${API}/libraries/${library.id}/availability?bookingType=monthly&startDate=${inDays(0)}&quantity=2`);
    expect(res.status).toBe(200);
    expect(res.body.data.paymentModes).toEqual(['online_qr', 'on_site']);
    expect((res.body.data.seats as { label: string }[]).map((x) => x.label)).toEqual(['A1', 'A2', 'B1']); // inactive seat hidden
    expect(res.body.data.seatTypes).toEqual([
      {
        seatType: 'standard',
        totalSeats: 2,
        availableSeats: 2,
        quotes: {
          online_qr: expect.objectContaining({ quantity: 2, unitPricePaise: 150000, extraChargePaise: 0, amountPaise: 300000 }),
          on_site: expect.objectContaining({ unitExtraChargePaise: 10000, extraChargePaise: 20000, amountPaise: 320000 }),
        },
      },
      { seatType: 'ac', totalSeats: 1, availableSeats: 0, quotes: null },
    ]);

    const filtered = await request(app).get(`${API}/libraries/${library.id}/availability?bookingType=monthly&startDate=${inDays(0)}&seatType=ac`);
    expect(filtered.body.data.seats).toEqual([expect.objectContaining({ label: 'B1', available: false })]);
  });

  it('uses the monthly anniversary period, so a booking near the month end blocks the seat', async () => {
    const { library, seats } = await publicLibrary({ seats: 1 });
    const student = await createStudent();
    const period = await request(app).get(`${API}/libraries/${library.id}/availability?bookingType=monthly&startDate=${inDays(1)}`);
    const endDate: string = period.body.data.period.endDate;
    expect(period.body.data.seats[0].available).toBe(true);

    // A one-day booking on the last day of the month covered by the period.
    const lastDayOffset = Math.round((new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${todayLocal()}T00:00:00Z`).getTime()) / 86_400_000);
    await createBooking({ studentId: student.id, libraryId: library.id, seatId: seats[0]!.id, startDate: inDays(lastDayOffset), status: 'confirmed' });
    const after = await request(app).get(`${API}/libraries/${library.id}/availability?bookingType=monthly&startDate=${inDays(1)}`);
    expect(after.body.data.seats[0].available).toBe(false);
  });

  it('accepts start dates from today to today + maxAdvanceDays only', async () => {
    const { library } = await publicLibrary();
    const url = (start: string, extra = '') => `${API}/libraries/${library.id}/availability?bookingType=monthly&startDate=${start}${extra}`;
    await request(app).get(url(inDays(30))).expect(200);

    const tooLate = await request(app).get(url(inDays(31)));
    expect(tooLate.status).toBe(422);
    expect(tooLate.body.error).toMatchObject({ code: 'DATE_OUT_OF_RANGE', details: { earliest: todayLocal(), latest: inDays(30) } });
    await request(app).get(url(inDays(-1))).expect(422);

    // The admin setting moves the window.
    await prisma.setting.create({ data: { key: 'max_advance_days', value: 45 } });
    await request(app).get(url(inDays(40))).expect(200);

    await request(app).get(url('2027-02-30')).expect(400);
    await request(app).get(url(inDays(1), '&quantity=7')).expect(400);
  });
});

describe('cities', () => {
  it('groups searchable libraries by city and area', async () => {
    await publicLibrary({ city: 'Pune', area: 'Kothrud' });
    await publicLibrary({ city: 'Pune', area: 'Kothrud' });
    await publicLibrary({ city: 'Pune', area: 'Baner' });
    await publicLibrary({ city: 'Nashik', area: null });
    const owner = await createOwner('approved');
    await createLibrary(owner.id, { status: 'draft' }); // not counted

    const res = await request(app).get(`${API}/meta/cities`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { city: 'Nashik', cityKey: 'nashik', libraryCount: 1, areas: [] },
      {
        city: 'Pune',
        cityKey: 'pune',
        libraryCount: 3,
        areas: [
          { area: 'Baner', areaKey: 'baner', libraryCount: 1 },
          { area: 'Kothrud', areaKey: 'kothrud', libraryCount: 2 },
        ],
      },
    ]);
  });
});

describe('OpenAPI', () => {
  it('documents the catalogue as public', async () => {
    const paths = (await request(app).get('/docs/openapi.json')).body.paths as Record<string, Record<string, { security: unknown }>>;
    expect(paths['/api/v1/libraries']?.get?.security).toEqual([]);
    expect(paths['/api/v1/libraries/{libraryId}/availability']?.get?.security).toEqual([]);
    expect(paths['/api/v1/owner/libraries/{libraryId}/seats/grid']?.post?.security).toEqual([{ bearerAuth: [] }]);
  });
});
