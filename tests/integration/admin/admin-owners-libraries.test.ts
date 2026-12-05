import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { createAdmin, createLibrary, createOwner, resetDatabase, type TestUser } from '../helpers/factories.js';

const app = createApp();
let admin: TestUser;

beforeEach(async () => {
  await resetDatabase();
  admin = await createAdmin();
});
afterAll(disconnectDatabase);

describe('admin · owners', () => {
  it('lists owners filtered by status', async () => {
    await createOwner('pending', 'Alpha Library');
    await createOwner('approved', 'Beta Library');
    const res = await request(app).get('/api/v1/admin/owners?status=pending').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0].businessName).toBe('Alpha Library');
  });

  it('approves a pending owner, records the reviewer, audit log and notification', async () => {
    const owner = await createOwner('pending');
    const res = await request(app).post(`/api/v1/admin/owners/${owner.id}/approve`).set(admin.auth).send({});
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'approved', reviewedById: admin.id, rejectionReason: null });

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: owner.id } });
    expect(audit).toMatchObject({ action: 'owner.approve', createdBy: admin.id, actorRole: 'admin', before: { status: 'pending' }, after: { status: 'approved' } });
    const notification = await prisma.notification.findFirstOrThrow({ where: { userId: owner.id } });
    expect(notification.type).toBe('owner_approve');

    const profile = await prisma.ownerProfile.findUniqueOrThrow({ where: { userId: owner.id } });
    expect(profile.updatedBy).toBe(admin.id);
    expect(profile.updatedAt.getTime()).toBeGreaterThanOrEqual(profile.createdAt.getTime());
  });

  it('requires a reason to reject and stores it', async () => {
    const owner = await createOwner('pending');
    expect((await request(app).post(`/api/v1/admin/owners/${owner.id}/reject`).set(admin.auth).send({})).status).toBe(400);
    const res = await request(app).post(`/api/v1/admin/owners/${owner.id}/reject`).set(admin.auth).send({ reason: 'Documents unreadable' });
    expect(res.body.data).toMatchObject({ status: 'rejected', rejectionReason: 'Documents unreadable' });
  });

  it('rejects invalid transitions with 409 and the allowed states', async () => {
    const owner = await createOwner('approved');
    const res = await request(app).post(`/api/v1/admin/owners/${owner.id}/approve`).set(admin.auth).send({});
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({ code: 'INVALID_STATUS_TRANSITION', details: { current: 'approved', allowedFrom: ['pending'] } });
  });

  it('suspends and reinstates', async () => {
    const owner = await createOwner('approved');
    const suspend = await request(app).post(`/api/v1/admin/owners/${owner.id}/suspend`).set(admin.auth).send({ reason: 'Commission unpaid' });
    expect(suspend.body.data.status).toBe('suspended');
    const reinstate = await request(app).post(`/api/v1/admin/owners/${owner.id}/reinstate`).set(admin.auth).send({});
    expect(reinstate.body.data.status).toBe('approved');
  });

  it('allows exactly one of two concurrent approvals', async () => {
    const owner = await createOwner('pending');
    const statuses = await Promise.all(
      [1, 2].map(async () => (await request(app).post(`/api/v1/admin/owners/${owner.id}/approve`).set(admin.auth).send({})).status),
    );
    expect(statuses.sort()).toEqual([200, 409]);
    expect(await prisma.auditLog.count({ where: { entityId: owner.id } })).toBe(1);
  });

  it('returns 404 for an unknown owner and 400 for a malformed id', async () => {
    expect((await request(app).get('/api/v1/admin/owners/00000000-0000-4000-8000-000000000000').set(admin.auth)).status).toBe(404);
    expect((await request(app).get('/api/v1/admin/owners/not-a-uuid').set(admin.auth)).status).toBe(400);
  });
});

describe('admin · libraries', () => {
  it('refuses approval while the owner is not approved', async () => {
    const owner = await createOwner('pending');
    const { library } = await createLibrary(owner.id);
    const res = await request(app).post(`/api/v1/admin/libraries/${library.id}/approve`).set(admin.auth).send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OWNER_NOT_APPROVED');
  });

  it('lists every readiness problem in one 422', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { acceptsOnSite: true, upiVpa: null, prices: [] });
    const res = await request(app).post(`/api/v1/admin/libraries/${library.id}/approve`).set(admin.auth).send({});
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('LIBRARY_INCOMPLETE');
    const codes = (res.body.error.details as { code: string }[]).map((p) => p.code).sort();
    expect(codes).toEqual(['MISSING_PRICE', 'NO_ONLINE_PAYEE']);
    expect((await prisma.library.findUniqueOrThrow({ where: { id: library.id } })).status).toBe('pending');
  });

  it('approves a ready library and notifies the owner', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id);
    const res = await request(app).post(`/api/v1/admin/libraries/${library.id}/approve`).set(admin.auth).send({});
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'approved', reviewedById: admin.id });
    expect(res.body.data.prices).toEqual([
      { seatType: 'standard', bookingType: 'monthly', pricePaise: 150000, onSiteExtraPaise: 0, onSitePricePaise: 150000 },
    ]);
    expect(res.body.data.seatSummary).toEqual([{ status: 'active', seatType: 'standard', count: 2 }]);
    expect(await prisma.notification.count({ where: { userId: owner.id, type: 'library_approve' } })).toBe(1);
  });

  it('filters by normalised city and status', async () => {
    const owner = await createOwner('approved');
    await createLibrary(owner.id);
    const res = await request(app).get('/api/v1/admin/libraries?city=%20PUNE%20&status=pending').set(admin.auth);
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0]).toMatchObject({ city: 'Pune', seatCount: 2 });
  });

  it('suspends with a reason and re-checks readiness on reinstate', async () => {
    const owner = await createOwner('approved');
    const { library } = await createLibrary(owner.id, { status: 'approved' });
    await request(app).post(`/api/v1/admin/libraries/${library.id}/suspend`).set(admin.auth).send({ reason: 'Complaints' }).expect(200);
    await prisma.libraryPrice.deleteMany({ where: { libraryId: library.id } });
    const res = await request(app).post(`/api/v1/admin/libraries/${library.id}/reinstate`).set(admin.auth).send({});
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('LIBRARY_INCOMPLETE');
  });
});
