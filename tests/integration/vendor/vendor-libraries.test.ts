import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { createAdmin, createLibrary, createOwner, createStudent, resetDatabase } from '../helpers/factories.js';

const app = createApp();
const LIBS = '/api/v1/owner/libraries';

const draftBody = {
  name: 'Shanti Study Centre',
  address: '12 FC Road, near Fergusson College',
  city: '  Pune ',
  area: 'Shivaji   Nagar',
  pincode: '411004',
  latitude: 18.5204,
  longitude: 73.8567,
  openingTime: '07:00',
  closingTime: '22:00',
  closedWeekdays: [0],
  facilities: ['Wi-Fi', 'AC', 'Lockers'],
  contactPhone: '98765 43210',
};

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

describe('creating a library', () => {
  it('creates a draft before owner approval, normalising search keys and inputs', async () => {
    const owner = await createOwner('pending');
    const res = await request(app).post(LIBS).set(owner.auth).send(draftBody);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      status: 'draft',
      city: 'Pune',
      area: 'Shivaji   Nagar',
      openingTime: '07:00',
      closingTime: '22:00',
      latitude: 18.5204,
      contactPhone: '+919876543210',
      prices: [],
      seatSummary: [],
    });
    // Online QR is on by default, so the missing UPI ID is reported too.
    expect((res.body.data.readinessProblems as { code: string }[]).map((p) => p.code).sort()).toEqual(['NO_ACTIVE_SEATS', 'NO_ONLINE_PAYEE']);

    const row = await prisma.library.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row).toMatchObject({ ownerId: owner.id, cityKey: 'pune', areaKey: 'shivaji nagar', createdBy: owner.id });
    expect(await prisma.auditLog.count({ where: { action: 'library.created', entityId: row.id } })).toBe(1);
  });

  it('allows one library per owner, also under parallel requests', async () => {
    const owner = await createOwner('approved');
    const results = await Promise.all(Array.from({ length: 5 }, () => request(app).post(LIBS).set(owner.auth).send(draftBody)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'LIBRARY_ALREADY_EXISTS')).toBe(true);
    expect(await prisma.library.count({ where: { ownerId: owner.id } })).toBe(1);
  });

  it('rejects incomplete pairs, bad values and unknown fields', async () => {
    const owner = await createOwner('approved');
    const bad = [
      { ...draftBody, closingTime: undefined },
      { ...draftBody, longitude: undefined },
      { ...draftBody, openingTime: '25:00' },
      { ...draftBody, pincode: '0110' },
      { ...draftBody, closedWeekdays: [1, 1] },
      { ...draftBody, status: 'approved' },
      { ...draftBody, ownerId: owner.id },
    ];
    for (const body of bad) {
      const res = await request(app).post(LIBS).set(owner.auth).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect(await prisma.library.count()).toBe(0);
  });

  it('refuses suspended owners', async () => {
    const owner = await createOwner('suspended');
    const res = await request(app).post(LIBS).set(owner.auth).send(draftBody);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OWNER_SUSPENDED');
  });
});

describe('reading and editing', () => {
  it('lists and shows only my library', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'draft' });
    const list = await request(app).get(LIBS).set(owner.auth).expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ id: library.id, status: 'draft' });
    const detail = await request(app).get(`${LIBS}/${library.id}`).set(owner.auth).expect(200);
    expect(detail.body.data.readinessProblems).toEqual([]);
  });

  it('audits only the fields that actually changed', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'draft' });
    const res = await request(app)
      .patch(`${LIBS}/${library.id}`)
      .set(owner.auth)
      .send({ name: 'Shanti Study Centre', rules: 'Silence please', closedWeekdays: [6, 0] });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ rules: 'Silence please', closedWeekdays: [0, 6], status: 'draft' });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'library.updated', entityId: library.id } });
    expect(audit.before).toEqual({ rules: null, closedWeekdays: [] }); // name was unchanged
    expect(audit.after).toEqual({ rules: 'Silence please', closedWeekdays: [0, 6] });
  });

  it('keeps an approved library live for ordinary edits but sends it back to review for identity changes', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'approved' });

    const minor = await request(app).patch(`${LIBS}/${library.id}`).set(owner.auth).send({ facilities: ['Wi-Fi'] });
    expect(minor.body.data.status).toBe('approved');

    const rename = await request(app).patch(`${LIBS}/${library.id}`).set(owner.auth).send({ name: 'Shanti Library & Cafe' });
    expect(rename.status).toBe(200);
    expect(rename.body.data.status).toBe('pending');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'library.updated', entityId: library.id, after: { path: ['status'], equals: 'pending' } } });
    expect(audit.reason).toContain('name');
  });

  it('lets a suspended library be read but not changed', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'suspended' });
    await request(app).get(`${LIBS}/${library.id}`).set(owner.auth).expect(200);
    const res = await request(app).patch(`${LIBS}/${library.id}`).set(owner.auth).send({ rules: 'x' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LIBRARY_SUSPENDED');
  });
});

describe('submission for approval', () => {
  it('requires an approved owner', async () => {
    const owner = await createOwner('pending');
    const { library } = await createLibrary(owner.id, { status: 'draft' });
    const res = await request(app).post(`${LIBS}/${library.id}/submit`).set(owner.auth);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'OWNER_NOT_APPROVED', details: { ownerStatus: 'pending' } });
  });

  it('lists every readiness problem', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'draft', seats: 0, prices: [], upiVpa: null });
    const res = await request(app).post(`${LIBS}/${library.id}/submit`).set(owner.auth);
    expect(res.status).toBe(422);
    expect((res.body.error.details as { code: string }[]).map((p) => p.code).sort()).toEqual(['NO_ACTIVE_SEATS', 'NO_ONLINE_PAYEE']);
  });

  it('goes draft → pending → approved end to end, and cannot be submitted twice', async () => {
    const owner = await createOwner('approved');
    const admin = await createAdmin();
    const { library } = await createLibrary(owner.id, { status: 'draft' });

    const submitted = await request(app).post(`${LIBS}/${library.id}/submit`).set(owner.auth);
    expect(submitted.status).toBe(200);
    expect(submitted.body.data.status).toBe('pending');
    expect(submitted.body.data.submittedAt).not.toBeNull();

    const again = await request(app).post(`${LIBS}/${library.id}/submit`).set(owner.auth);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('INVALID_STATUS_TRANSITION');

    await request(app).post(`/api/v1/admin/libraries/${library.id}/approve`).set(admin.auth).send({}).expect(200);
    const mine = await request(app).get(`${LIBS}/${library.id}`).set(owner.auth);
    expect(mine.body.data.status).toBe('approved');
  });

  it('lets a rejected library be fixed and resubmitted', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'rejected' });
    const res = await request(app).post(`${LIBS}/${library.id}/submit`).set(owner.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'pending', rejectionReason: null });
  });
});

describe('pause and resume', () => {
  it('toggles new bookings idempotently, auditing only real changes', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'approved' });
    const paused = await request(app).post(`${LIBS}/${library.id}/pause`).set(owner.auth).expect(200);
    expect(paused.body.data.isAcceptingBookings).toBe(false);
    await request(app).post(`${LIBS}/${library.id}/pause`).set(owner.auth).expect(200);
    expect(await prisma.auditLog.count({ where: { action: 'library.paused', entityId: library.id } })).toBe(1);

    const resumed = await request(app).post(`${LIBS}/${library.id}/resume`).set(owner.auth).expect(200);
    expect(resumed.body.data).toMatchObject({ isAcceptingBookings: true, status: 'approved' });
  });
});

describe('ownership (IDOR)', () => {
  it("answers 404 for every route on another owner's library and changes nothing", async () => {
    const ownerA = await createOwner('approved');
    const ownerB = await createOwner('approved');
    const { library } = await createLibrary(ownerA.id, { status: 'approved' });
    const before = await prisma.library.findUniqueOrThrow({ where: { id: library.id } });
    const id = library.id;

    const attempts: [string, () => request.Test][] = [
      ['GET detail', () => request(app).get(`${LIBS}/${id}`)],
      ['PATCH', () => request(app).patch(`${LIBS}/${id}`).send({ rules: 'hijacked' })],
      ['submit', () => request(app).post(`${LIBS}/${id}/submit`)],
      ['pause', () => request(app).post(`${LIBS}/${id}/pause`)],
      ['resume', () => request(app).post(`${LIBS}/${id}/resume`)],
      ['GET prices', () => request(app).get(`${LIBS}/${id}/prices`)],
      ['PUT prices', () => request(app).put(`${LIBS}/${id}/prices`).send({ prices: [{ seatType: 'standard', bookingType: 'monthly', pricePaise: 1 }] })],
      ['preview', () => request(app).get(`${LIBS}/${id}/prices/preview?bookingType=monthly&paymentMode=online_qr`)],
      ['GET payment settings', () => request(app).get(`${LIBS}/${id}/payment-settings`)],
      [
        'PUT payment settings',
        () =>
          request(app)
            .put(`${LIBS}/${id}/payment-settings`)
            .send({ acceptsOnlineQr: true, acceptsOnSite: false, upiVpa: 'thief@upi', upiPayeeName: null, paymentQrPath: null }),
      ],
      ['deactivate QR', () => request(app).post(`${LIBS}/${id}/payment-settings/deactivate-qr`)],
    ];
    for (const [label, attempt] of attempts) {
      const res = await attempt().set(ownerB.auth);
      expect(res.status, label).toBe(404);
      expect(res.body.error.code, label).toBe('NOT_FOUND');
    }

    const after = await prisma.library.findUniqueOrThrow({ where: { id } });
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.upiVpa).toBe('shanti@upi');
    expect(await prisma.libraryPrice.findMany({ where: { libraryId: id }, select: { pricePaise: true } })).toEqual([{ pricePaise: 150_000n }]);
  });

  it('keeps students out of the owner library routes', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'approved' });
    const student = await createStudent();
    await request(app).get(`${LIBS}/${library.id}`).set(student.auth).expect(403);
  });
});
