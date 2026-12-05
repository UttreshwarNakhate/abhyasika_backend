import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase } from '../../../src/db/prisma.js';
import { addDays, todayLocal } from '../../../src/shared/dates.js';
import { createAdmin, createStudent, resetDatabase } from '../helpers/factories.js';

const app = createApp();
const OWNER = '/api/v1/owner';

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

/**
 * Phase 4 acceptance: a real owner goes from registration to a library students can find and
 * see availability for, using only the API (no factory-created seats or prices).
 */
describe('owner onboarding, end to end', () => {
  it('register → draft → seats → prices → QR → submit → approve → public search and availability', async () => {
    const user = await createStudent();
    const admin = await createAdmin();
    const owner = user.auth;

    await request(app).post(`${OWNER}/register`).set(owner).send({ businessName: 'Shanti Abhyasika' }).expect(201);
    const created = await request(app)
      .post(`${OWNER}/libraries`)
      .set(owner)
      .send({ name: 'Shanti Study Centre', address: '12 FC Road, Pune', city: 'Pune', area: 'Shivajinagar' })
      .expect(201);
    const libraryId: string = created.body.data.id;
    const lib = `${OWNER}/libraries/${libraryId}`;

    await request(app).post(`${lib}/seats/grid`).set(owner).send({ rows: 3, cols: 4 }).expect(201);
    await request(app)
      .put(`${lib}/prices`)
      .set(owner)
      .send({
        prices: [
          { seatType: 'standard', bookingType: 'daily', pricePaise: 8_000, onSiteExtraPaise: 1_000 },
          { seatType: 'standard', bookingType: 'monthly', pricePaise: 120_000 },
        ],
      })
      .expect(200);
    await request(app)
      .put(`${lib}/payment-settings`)
      .set(owner)
      .send({ acceptsOnlineQr: true, acceptsOnSite: true, upiVpa: 'shanti@okaxis', upiPayeeName: 'Shanti Study Centre', paymentQrPath: null })
      .expect(200);

    // The owner is not approved yet: submission waits for the admin.
    await request(app).post(`${lib}/submit`).set(owner).expect(409);
    await request(app).post(`/api/v1/admin/owners/${user.id}/approve`).set(admin.auth).send({}).expect(200);

    const ready = await request(app).get(lib).set(owner).expect(200);
    expect(ready.body.data.readinessProblems).toEqual([]);
    await request(app).post(`${lib}/submit`).set(owner).expect(200);
    await request(app).get(`/api/v1/libraries/${libraryId}`).expect(404); // pending: not public yet
    await request(app).post(`/api/v1/admin/libraries/${libraryId}/approve`).set(admin.auth).send({}).expect(200);

    const search = await request(app).get('/api/v1/libraries?city=pune');
    expect(search.body.data).toEqual([expect.objectContaining({ id: libraryId, activeSeats: 12, fromPricePaise: { daily: 8000, monthly: 120000 } })]);

    // Block one seat; it disappears from availability for those dates.
    const grid = await request(app).get(`${lib}/seats`).set(owner);
    const b2 = (grid.body.data.seats as { id: string; label: string }[]).find((s) => s.label === 'B2')!;
    const start = addDays(todayLocal(), 2);
    await request(app).post(`${lib}/seats/${b2.id}/blocks`).set(owner).send({ startDate: start, endDate: start, reason: 'Repair' }).expect(201);

    const avail = await request(app).get(`/api/v1/libraries/${libraryId}/availability?bookingType=daily&startDate=${start}&quantity=2`);
    expect(avail.status).toBe(200);
    expect(avail.body.data.summary).toEqual({ totalSeats: 12, availableSeats: 11 });
    expect((avail.body.data.seats as { label: string; available: boolean }[]).find((s) => s.label === 'B2')?.available).toBe(false);
    expect(avail.body.data.seatTypes[0].quotes).toMatchObject({ online_qr: { amountPaise: 16000 }, on_site: { amountPaise: 18000 } });
  });
});
