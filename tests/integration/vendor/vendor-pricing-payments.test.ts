import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { createBooking, createLibrary, createOwner, createStudent, resetDatabase } from '../helpers/factories.js';

const app = createApp();
const LIBS = '/api/v1/owner/libraries';

const daily = { seatType: 'standard', bookingType: 'daily', pricePaise: 10_000, onSiteExtraPaise: 2_000 };
const monthly = { seatType: 'standard', bookingType: 'monthly', pricePaise: 150_000 };
const matrix = [daily, monthly];

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

async function ownerWithLibrary(status: 'draft' | 'approved' = 'draft', options: Parameters<typeof createLibrary>[1] = {}) {
  const owner = await createOwner('approved');
  const { library, seats } = await createLibrary(owner.id, { status, ...options });
  return { owner, library, seats };
}

describe('price matrix', () => {
  it('replaces the matrix, returns the on-site breakdown and audits before/after', async () => {
    const { owner, library } = await ownerWithLibrary();
    const res = await request(app).put(`${LIBS}/${library.id}/prices`).set(owner.auth).send({ prices: matrix });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({ seatType: 'standard', bookingType: 'daily', pricePaise: 10000, onSiteExtraPaise: 2000, onSitePricePaise: 12000 }),
      expect.objectContaining({ seatType: 'standard', bookingType: 'monthly', pricePaise: 150000, onSiteExtraPaise: 0, onSitePricePaise: 150000 }),
    ]);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'library.prices_updated', entityId: library.id } });
    expect(audit.before).toEqual([{ seatType: 'standard', bookingType: 'monthly', pricePaise: 150000, onSiteExtraPaise: 0 }]);
    expect(audit.after).toHaveLength(2);

    // Same matrix again: no change, no new audit row. Fewer rows: missing rows are removed.
    await request(app).put(`${LIBS}/${library.id}/prices`).set(owner.auth).send({ prices: matrix }).expect(200);
    expect(await prisma.auditLog.count({ where: { action: 'library.prices_updated' } })).toBe(1);
    const trimmed = await request(app).put(`${LIBS}/${library.id}/prices`).set(owner.auth).send({ prices: [daily] });
    expect(trimmed.body.data).toHaveLength(1);
    const listed = await request(app).get(`${LIBS}/${library.id}/prices`).set(owner.auth).expect(200);
    expect(listed.body.data).toEqual(trimmed.body.data);
  });

  it('rejects invalid amounts and duplicate rows without touching stored prices', async () => {
    const { owner, library } = await ownerWithLibrary();
    const bodies = [
      { prices: [{ ...monthly, pricePaise: 0 }] },
      { prices: [{ ...monthly, pricePaise: -100 }] },
      { prices: [{ ...monthly, onSiteExtraPaise: -1 }] },
      { prices: [{ ...monthly, pricePaise: 12.5 }] },
      { prices: [monthly, { ...monthly, pricePaise: 1 }] },
      { prices: [{ ...monthly, seatType: 'AC Room' }] },
    ];
    for (const body of bodies) {
      await request(app).put(`${LIBS}/${library.id}/prices`).set(owner.auth).send(body).expect(400);
    }
    expect(await prisma.libraryPrice.count({ where: { libraryId: library.id } })).toBe(1);
  });

  it('keeps a live library bookable: every active seat type must keep a price', async () => {
    const { owner, library } = await ownerWithLibrary('approved');
    const res = await request(app)
      .put(`${LIBS}/${library.id}/prices`)
      .set(owner.auth)
      .send({ prices: [{ seatType: 'ac', bookingType: 'monthly', pricePaise: 200_000 }] });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'LIBRARY_INCOMPLETE', details: [{ code: 'MISSING_PRICE', seatType: 'standard' }] });

    // A draft may be left without prices while the owner is still setting up.
    const draft = await ownerWithLibrary('draft');
    const cleared = await request(app).put(`${LIBS}/${draft.library.id}/prices`).set(draft.owner.auth).send({ prices: [] });
    expect(cleared.status).toBe(200);
    expect(cleared.body.data).toEqual([]);
  });

  it('never changes the price snapshot of existing bookings', async () => {
    const { owner, library, seats } = await ownerWithLibrary('approved');
    const student = await createStudent();
    const booking = await createBooking({ studentId: student.id, libraryId: library.id, seatId: seats[0]!.id, unitPricePaise: 150_000n });
    await request(app)
      .put(`${LIBS}/${library.id}/prices`)
      .set(owner.auth)
      .send({ prices: [{ ...monthly, pricePaise: 999_000 }] })
      .expect(200);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).toMatchObject({ unitPricePaise: 150_000n, amountPaise: 150_000n });
  });

  it('is not allowed while the library is suspended', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'suspended' });
    const res = await request(app).put(`${LIBS}/${library.id}/prices`).set(owner.auth).send({ prices: matrix });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LIBRARY_SUSPENDED');
  });
});

describe('price preview', () => {
  it('computes the same breakdown the booking engine will freeze', async () => {
    const { owner, library } = await ownerWithLibrary('draft', { acceptsOnSite: true, prices: [{ bookingType: 'daily', pricePaise: 10_000n, onSiteExtraPaise: 2_000n }] });
    const onSite = await request(app).get(`${LIBS}/${library.id}/prices/preview?bookingType=daily&paymentMode=on_site&quantity=3`).set(owner.auth);
    expect(onSite.status).toBe(200);
    expect(onSite.body.data).toEqual({
      seatType: 'standard',
      bookingType: 'daily',
      paymentMode: 'on_site',
      quantity: 3,
      unitPricePaise: 10000,
      unitExtraChargePaise: 2000,
      baseAmountPaise: 30000,
      extraChargePaise: 6000,
      amountPaise: 36000,
      paymentModeAccepted: true,
    });

    const online = await request(app).get(`${LIBS}/${library.id}/prices/preview?bookingType=daily&paymentMode=online_qr&quantity=3`).set(owner.auth);
    expect(online.body.data).toMatchObject({ extraChargePaise: 0, amountPaise: 30000 });
  });

  it('reports unaccepted modes, missing prices and out-of-range quantities', async () => {
    const { owner, library } = await ownerWithLibrary('draft', { acceptsOnSite: false });
    const unaccepted = await request(app).get(`${LIBS}/${library.id}/prices/preview?bookingType=monthly&paymentMode=on_site`).set(owner.auth);
    expect(unaccepted.body.data).toMatchObject({ amountPaise: 150000, paymentModeAccepted: false });

    const missing = await request(app).get(`${LIBS}/${library.id}/prices/preview?bookingType=daily&paymentMode=online_qr`).set(owner.auth);
    expect(missing.status).toBe(422);
    expect(missing.body.error.code).toBe('PRICE_NOT_CONFIGURED');

    await request(app).get(`${LIBS}/${library.id}/prices/preview?bookingType=monthly&paymentMode=online_qr&quantity=7`).set(owner.auth).expect(400);
  });
});

describe('payment settings (vendor business QR)', () => {
  const settings = (libraryId: string) => ({
    acceptsOnlineQr: true,
    acceptsOnSite: true,
    upiVpa: 'Shanti.Library@OKAXIS',
    upiPayeeName: 'Shanti Study Centre',
    paymentQrPath: `libraries/${libraryId}/business-qr.png`,
  });

  it('shows the current configuration', async () => {
    const { owner, library } = await ownerWithLibrary();
    const res = await request(app).get(`${LIBS}/${library.id}/payment-settings`).set(owner.auth).expect(200);
    expect(res.body.data).toEqual({
      acceptsOnlineQr: true,
      acceptsOnSite: false,
      upiVpa: 'shanti@upi',
      upiPayeeName: null,
      paymentQrPath: null,
      onlineQrConfigured: true,
    });
  });

  it('registers / replaces the QR with an audit record and an owner alert', async () => {
    const { owner, library } = await ownerWithLibrary('approved');
    const res = await request(app).put(`${LIBS}/${library.id}/payment-settings`).set(owner.auth).send(settings(library.id));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ upiVpa: 'shanti.library@okaxis', acceptsOnSite: true, onlineQrConfigured: true });

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'library.payment_settings_updated', entityId: library.id } });
    expect(audit.before).toMatchObject({ upiVpa: 'shanti@upi' });
    expect(audit.after).toMatchObject({ upiVpa: 'shanti.library@okaxis' });
    expect(await prisma.notification.count({ where: { userId: owner.id, type: 'payment_settings_changed' } })).toBe(1);
  });

  it("refuses QR images outside the library's own storage folder", async () => {
    const { owner, library } = await ownerWithLibrary();
    const other = await ownerWithLibrary();
    const res = await request(app)
      .put(`${LIBS}/${library.id}/payment-settings`)
      .set(owner.auth)
      .send({ ...settings(library.id), paymentQrPath: `libraries/${other.library.id}/business-qr.png` });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0]).toMatchObject({ path: 'paymentQrPath' });
  });

  it('requires a payee for online payments and at least one payment mode', async () => {
    const { owner, library } = await ownerWithLibrary();
    const noPayee = { ...settings(library.id), upiVpa: null, paymentQrPath: null };
    await request(app).put(`${LIBS}/${library.id}/payment-settings`).set(owner.auth).send(noPayee).expect(400);
    const noMode = { ...settings(library.id), acceptsOnlineQr: false, acceptsOnSite: false };
    await request(app).put(`${LIBS}/${library.id}/payment-settings`).set(owner.auth).send(noMode).expect(400);
  });

  it('deactivates the QR only while on-site payments remain available', async () => {
    const { owner, library } = await ownerWithLibrary('approved');
    const blocked = await request(app).post(`${LIBS}/${library.id}/payment-settings/deactivate-qr`).set(owner.auth);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('PAYMENT_MODE_REQUIRED');

    await request(app).put(`${LIBS}/${library.id}/payment-settings`).set(owner.auth).send(settings(library.id)).expect(200);
    const res = await request(app).post(`${LIBS}/${library.id}/payment-settings/deactivate-qr`).set(owner.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      acceptsOnlineQr: false,
      acceptsOnSite: true,
      upiVpa: null,
      upiPayeeName: null,
      paymentQrPath: null,
      onlineQrConfigured: false,
    });
    expect(await prisma.auditLog.count({ where: { action: 'library.qr_deactivated', entityId: library.id } })).toBe(1);
  });
});

describe('OpenAPI', () => {
  it('documents the owner surface as authenticated', async () => {
    const res = await request(app).get('/docs/openapi.json');
    const paths = res.body.paths as Record<string, Record<string, { security: unknown }>>;
    expect(paths['/api/v1/owner/register']?.post?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/api/v1/owner/libraries/{libraryId}/prices']?.put?.security).toEqual([{ bearerAuth: [] }]);
    expect(paths['/api/v1/owner/libraries/{libraryId}/payment-settings/deactivate-qr']?.post).toBeDefined();
  });
});
