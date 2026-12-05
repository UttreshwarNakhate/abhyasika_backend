import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { addDays, todayLocal } from '../../../src/shared/dates.js';
import { createBooking, createLibrary, createOwner, createStudent, resetDatabase } from '../helpers/factories.js';

const app = createApp();
const LIBS = '/api/v1/owner/libraries';

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

const inDays = (n: number) => addDays(todayLocal(), n);

async function ownerWithLibrary(status: 'draft' | 'approved' = 'draft', seats = 0) {
  const owner = await createOwner('approved');
  const { library, seats: rows } = await createLibrary(owner.id, { status, seats });
  return { owner, library, seats: rows };
}

describe('seat grid', () => {
  it('creates a labelled grid in one go and appends later grids below it', async () => {
    const { owner, library } = await ownerWithLibrary();
    const res = await request(app).post(`${LIBS}/${library.id}/seats/grid`).set(owner.auth).send({ rows: 2, cols: 3 });
    expect(res.status).toBe(201);
    expect(res.body.data.summary).toEqual({ total: 6, active: 6, inactive: 0, rows: 2, cols: 3 });
    expect((res.body.data.seats as { label: string }[]).map((s) => s.label)).toEqual(['A1', 'A2', 'A3', 'B1', 'B2', 'B3']);
    expect(res.body.data.seats[0]).toMatchObject({ rowNo: 1, colNo: 1, seatType: 'standard', status: 'active', blocks: [] });

    const more = await request(app).post(`${LIBS}/${library.id}/seats/grid`).set(owner.auth).send({ rows: 1, cols: 2, seatType: 'ac', labelPrefix: 'ac-' });
    expect(more.status).toBe(201);
    expect((more.body.data.seats as { label: string; rowNo: number }[]).slice(-2).map((s) => [s.label, s.rowNo])).toEqual([
      ['AC-C1', 3],
      ['AC-C2', 3],
    ]);
    expect(await prisma.auditLog.count({ where: { action: 'seat.grid_created', entityId: library.id } })).toBe(2);

    // The owner's library view now reports seats, so readiness no longer lists NO_ACTIVE_SEATS.
    const detail = await request(app).get(`${LIBS}/${library.id}`).set(owner.auth);
    expect((detail.body.data.readinessProblems as { code: string }[]).map((p) => p.code)).not.toContain('NO_ACTIVE_SEATS');
  });

  it('refuses clashing labels or positions and changes nothing', async () => {
    const { owner, library } = await ownerWithLibrary('draft', 2); // A1 (1,1), A2 (1,2)
    const label = await request(app).post(`${LIBS}/${library.id}/seats`).set(owner.auth).send({ label: 'a1', rowNo: 5, colNo: 5 });
    expect(label.status).toBe(409);
    expect(label.body.error.code).toBe('SEAT_LAYOUT_CONFLICT');
    expect(label.body.error.details.existing).toEqual([expect.objectContaining({ label: 'A1' })]);

    await request(app).post(`${LIBS}/${library.id}/seats`).set(owner.auth).send({ label: 'Z9', rowNo: 1, colNo: 2 }).expect(409);
    await request(app).post(`${LIBS}/${library.id}/seats/grid`).set(owner.auth).send({ rows: 1, cols: 3, startRow: 1 }).expect(409);
    expect(await prisma.seat.count({ where: { libraryId: library.id } })).toBe(2);

    const ok = await request(app).post(`${LIBS}/${library.id}/seats`).set(owner.auth).send({ label: 'B1', rowNo: 2, colNo: 1 });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ label: 'B1', seatType: 'standard', status: 'active' });
  });

  it('caps a library at 500 seats', async () => {
    const { owner, library } = await ownerWithLibrary();
    await request(app).post(`${LIBS}/${library.id}/seats/grid`).set(owner.auth).send({ rows: 50, cols: 10 }).expect(201);
    const res = await request(app).post(`${LIBS}/${library.id}/seats`).set(owner.auth).send({ label: 'X1', rowNo: 60, colNo: 1 });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'SEAT_LIMIT_REACHED', details: { current: 500, adding: 1, max: 500 } });
  });

  it('keeps a live library sellable: new active seats need a priced seat type', async () => {
    const { owner, library } = await ownerWithLibrary('approved', 2); // prices: standard only
    const res = await request(app).post(`${LIBS}/${library.id}/seats/grid`).set(owner.auth).send({ rows: 1, cols: 4, seatType: 'ac' });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'LIBRARY_INCOMPLETE', details: [{ code: 'MISSING_PRICE', seatType: 'ac' }] });

    const draft = await ownerWithLibrary('draft');
    await request(app).post(`${LIBS}/${draft.library.id}/seats/grid`).set(draft.owner.auth).send({ rows: 1, cols: 4, seatType: 'ac' }).expect(201);
  });

  it('validates bodies strictly', async () => {
    const { owner, library } = await ownerWithLibrary();
    for (const body of [{ rows: 0, cols: 1 }, { rows: 1, cols: 51 }, { rows: 1, cols: 1, seatType: 'AC Room' }, { rows: 1, cols: 1, libraryId: library.id }]) {
      await request(app).post(`${LIBS}/${library.id}/seats/grid`).set(owner.auth).send(body).expect(400);
    }
  });
});

describe('editing seats', () => {
  it('renames and moves a seat with an audit of the changed fields only', async () => {
    const { owner, library, seats } = await ownerWithLibrary('draft', 2);
    const seat = seats[0]!;
    const res = await request(app).patch(`${LIBS}/${library.id}/seats/${seat.id}`).set(owner.auth).send({ label: 'A1', rowNo: 3 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ label: 'A1', rowNo: 3, colNo: 1 });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'seat.updated', entityId: seat.id } });
    expect(audit).toMatchObject({ before: { rowNo: 1 }, after: { rowNo: 3 } });

    const clash = await request(app).patch(`${LIBS}/${library.id}/seats/${seat.id}`).set(owner.auth).send({ label: 'A2' });
    expect(clash.status).toBe(409);
  });

  it('refuses a seat type change while the seat has live bookings, but not for past or dead ones', async () => {
    const { owner, library, seats } = await ownerWithLibrary('draft', 2);
    const student = await createStudent();
    const [booked, other] = [seats[0]!, seats[1]!];
    await createBooking({ studentId: student.id, libraryId: library.id, seatId: booked.id, startDate: inDays(3), status: 'confirmed' });

    const res = await request(app).patch(`${LIBS}/${library.id}/seats/${booked.id}`).set(owner.auth).send({ seatType: 'ac' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'SEAT_HAS_BOOKINGS', details: { liveBookings: 1 } });

    // A finished booking and an expired (unswept) hold do not hold the seat any more.
    await createBooking({ studentId: student.id, libraryId: library.id, seatId: other.id, startDate: inDays(-10), status: 'confirmed' });
    const hold = await createBooking({ studentId: student.id, libraryId: library.id, seatId: other.id, startDate: inDays(2), status: 'pending_payment' });
    await prisma.booking.update({ where: { id: hold.id }, data: { holdExpiresAt: new Date(Date.now() - 60_000) } });
    await request(app).patch(`${LIBS}/${library.id}/seats/${other.id}`).set(owner.auth).send({ seatType: 'ac' }).expect(200);
  });

  it('deactivates and reactivates idempotently, honouring existing bookings', async () => {
    const { owner, library, seats } = await ownerWithLibrary('approved', 2);
    const student = await createStudent();
    const seat = seats[0]!;
    await createBooking({ studentId: student.id, libraryId: library.id, seatId: seat.id, startDate: inDays(1), status: 'payment_submitted' });

    const off = await request(app).post(`${LIBS}/${library.id}/seats/${seat.id}/deactivate`).set(owner.auth);
    expect(off.status).toBe(200);
    expect(off.body.data).toMatchObject({ status: 'inactive', liveBookings: 1 });
    await request(app).post(`${LIBS}/${library.id}/seats/${seat.id}/deactivate`).set(owner.auth).expect(200);
    expect(await prisma.auditLog.count({ where: { action: 'seat.deactivated', entityId: seat.id } })).toBe(1);
    expect(await prisma.booking.count({ where: { seatId: seat.id, status: 'payment_submitted' } })).toBe(1);

    const on = await request(app).post(`${LIBS}/${library.id}/seats/${seat.id}/activate`).set(owner.auth);
    expect(on.body.data.status).toBe('active');
  });
});

describe('seat blocks', () => {
  it('blocks, lists and unblocks a seat', async () => {
    const { owner, library, seats } = await ownerWithLibrary('approved', 1);
    const seat = seats[0]!;
    const base = `${LIBS}/${library.id}/seats/${seat.id}/blocks`;

    const res = await request(app).post(base).set(owner.auth).send({ startDate: inDays(5), endDate: inDays(7), reason: 'Painting work' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ seatId: seat.id, startDate: inDays(5), endDate: inDays(7), reason: 'Painting work', removedAt: null });
    expect(await prisma.auditLog.count({ where: { action: 'seat.blocked', entityId: seat.id } })).toBe(1);

    const listed = await request(app).get(base).set(owner.auth).expect(200);
    expect(listed.body.data).toHaveLength(1);
    const grid = await request(app).get(`${LIBS}/${library.id}/seats`).set(owner.auth);
    expect(grid.body.data.seats[0].blocks).toHaveLength(1);

    const removed = await request(app).delete(`${base}/${res.body.data.id}`).set(owner.auth);
    expect(removed.status).toBe(200);
    expect(removed.body.data.removedAt).not.toBeNull();
    await request(app).delete(`${base}/${res.body.data.id}`).set(owner.auth).expect(404);

    expect((await request(app).get(base).set(owner.auth)).body.data).toEqual([]);
    expect((await request(app).get(`${base}?scope=all`).set(owner.auth)).body.data).toHaveLength(1);
    // The dates are free again.
    await request(app).post(base).set(owner.auth).send({ startDate: inDays(6), endDate: inDays(6) }).expect(201);
  });

  it('refuses overlapping blocks, live bookings and past dates', async () => {
    const { owner, library, seats } = await ownerWithLibrary('approved', 2);
    const student = await createStudent();
    const [seat, booked] = [seats[0]!, seats[1]!];
    const base = `${LIBS}/${library.id}/seats/${seat.id}/blocks`;

    await request(app).post(base).set(owner.auth).send({ startDate: inDays(10), endDate: inDays(12) }).expect(201);
    const overlap = await request(app).post(base).set(owner.auth).send({ startDate: inDays(12), endDate: inDays(14) });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error.code).toBe('SEAT_ALREADY_BLOCKED');
    await request(app).post(base).set(owner.auth).send({ startDate: inDays(13), endDate: inDays(14) }).expect(201); // adjacent is fine

    await createBooking({ studentId: student.id, libraryId: library.id, seatId: booked.id, startDate: inDays(3), quantity: 3, status: 'confirmed' });
    const onBooking = await request(app)
      .post(`${LIBS}/${library.id}/seats/${booked.id}/blocks`)
      .set(owner.auth)
      .send({ startDate: inDays(5), endDate: inDays(9) });
    expect(onBooking.status).toBe(409);
    expect(onBooking.body.error).toMatchObject({ code: 'SEAT_HAS_BOOKINGS', details: { liveBookings: 1 } });
    await request(app).post(`${LIBS}/${library.id}/seats/${booked.id}/blocks`).set(owner.auth).send({ startDate: inDays(6), endDate: inDays(9) }).expect(201);

    const past = await request(app).post(base).set(owner.auth).send({ startDate: inDays(-1), endDate: inDays(1) });
    expect(past.status).toBe(422);
    expect(past.body.error).toMatchObject({ code: 'DATE_OUT_OF_RANGE', details: { field: 'startDate', earliest: todayLocal() } });
  });

  it('lets only one of many parallel overlapping blocks through', async () => {
    const { owner, library, seats } = await ownerWithLibrary('approved', 1);
    const base = `${LIBS}/${library.id}/seats/${seats[0]!.id}/blocks`;
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => request(app).post(base).set(owner.auth).send({ startDate: inDays(20 + (i % 2)), endDate: inDays(22) })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'SEAT_ALREADY_BLOCKED')).toBe(true);
    expect(await prisma.seatBlock.count({ where: { removedAt: null } })).toBe(1);
  });
});

describe('ownership (IDOR)', () => {
  it("answers 404 on another owner's seats and on seats addressed through the wrong library", async () => {
    const a = await ownerWithLibrary('approved', 1);
    const b = await ownerWithLibrary('approved', 1);
    const seatA = a.seats[0]!;
    const block = await prisma.seatBlock.create({
      data: { seatId: seatA.id, startDate: new Date(`${inDays(3)}T00:00:00Z`), endDate: new Date(`${inDays(3)}T00:00:00Z`), createdBy: a.owner.id },
    });
    const lib = a.library.id;
    const attempts: [string, () => request.Test][] = [
      ['GET seats', () => request(app).get(`${LIBS}/${lib}/seats`)],
      ['POST grid', () => request(app).post(`${LIBS}/${lib}/seats/grid`).send({ rows: 1, cols: 1, startRow: 9 })],
      ['POST seat', () => request(app).post(`${LIBS}/${lib}/seats`).send({ label: 'Q1', rowNo: 9, colNo: 9 })],
      ['PATCH seat', () => request(app).patch(`${LIBS}/${lib}/seats/${seatA.id}`).send({ label: 'HIJACK' })],
      ['deactivate', () => request(app).post(`${LIBS}/${lib}/seats/${seatA.id}/deactivate`)],
      ['activate', () => request(app).post(`${LIBS}/${lib}/seats/${seatA.id}/activate`)],
      ['GET blocks', () => request(app).get(`${LIBS}/${lib}/seats/${seatA.id}/blocks`)],
      ['POST block', () => request(app).post(`${LIBS}/${lib}/seats/${seatA.id}/blocks`).send({ startDate: inDays(9), endDate: inDays(9) })],
      ['DELETE block', () => request(app).delete(`${LIBS}/${lib}/seats/${seatA.id}/blocks/${block.id}`)],
      // B's own library id with A's seat id
      ['seat via own library', () => request(app).patch(`${LIBS}/${b.library.id}/seats/${seatA.id}`).send({ label: 'HIJACK' })],
      ['block via own library', () => request(app).delete(`${LIBS}/${b.library.id}/seats/${seatA.id}/blocks/${block.id}`)],
    ];
    for (const [label, attempt] of attempts) {
      const res = await attempt().set(b.owner.auth);
      expect(res.status, label).toBe(404);
    }
    expect(await prisma.seat.findUniqueOrThrow({ where: { id: seatA.id } })).toMatchObject({ label: 'A1', status: 'active' });
    expect(await prisma.seat.count({ where: { libraryId: lib } })).toBe(1);
    expect(await prisma.seatBlock.count({ where: { removedAt: null } })).toBe(1);
  });

  it('allows reads but no seat changes on a suspended library', async () => {
    const owner = await createOwner('approved');
    const { library, seats } = await createLibrary(owner.id, { status: 'suspended', seats: 1 });
    await request(app).get(`${LIBS}/${library.id}/seats`).set(owner.auth).expect(200);
    const res = await request(app).post(`${LIBS}/${library.id}/seats/${seats[0]!.id}/deactivate`).set(owner.auth);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LIBRARY_SUSPENDED');
  });
});
