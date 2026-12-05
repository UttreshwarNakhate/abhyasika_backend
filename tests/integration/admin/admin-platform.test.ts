import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { createAdmin, createOwner, createOwnerWithConfirmedBookings, createStudent, resetDatabase, type TestUser } from '../helpers/factories.js';

const app = createApp();
let admin: TestUser;

beforeEach(async () => {
  await resetDatabase();
  admin = await createAdmin();
});
afterAll(disconnectDatabase);

describe('admin · settings', () => {
  it('returns defaults with commission unconfigured', async () => {
    const res = await request(app).get('/api/v1/admin/settings').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.settings).toEqual({
      commissionBp: null,
      onlineHoldMinutes: 15,
      onsiteHoldHours: 24,
      verificationSlaHours: 24,
      maxAdvanceDays: 30,
    });
  });

  it('updates settings with an audit trail of before/after values', async () => {
    const res = await request(app).patch('/api/v1/admin/settings').set(admin.auth).send({ commissionBp: 800, reason: 'Launch commission 8%' });
    expect(res.status).toBe(200);
    expect(res.body.data.settings.commissionBp).toBe(800);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'setting.updated' } });
    expect(audit).toMatchObject({ entityId: 'commission_bp', before: { value: null }, after: { value: 800 }, reason: 'Launch commission 8%' });

    // Unchanged values are not re-written or audited.
    await request(app).patch('/api/v1/admin/settings').set(admin.auth).send({ commissionBp: 800, reason: 'No-op' }).expect(200);
    expect(await prisma.auditLog.count({ where: { action: 'setting.updated' } })).toBe(1);
  });

  it('rejects invalid values and unknown keys', async () => {
    expect((await request(app).patch('/api/v1/admin/settings').set(admin.auth).send({ commissionBp: 20_000, reason: 'oops' })).status).toBe(400);
    expect((await request(app).patch('/api/v1/admin/settings').set(admin.auth).send({ holdForever: true, reason: 'oops' })).status).toBe(400);
  });
});

describe('admin · users', () => {
  it('lists users by role and searches by phone', async () => {
    const student = await createStudent();
    await createOwner('pending');
    const byRole = await request(app).get('/api/v1/admin/users?role=student').set(admin.auth);
    expect(byRole.body.meta.total).toBe(1);
    expect(byRole.body.data[0]).toMatchObject({ id: student.id, roles: ['student'] });

    const byPhone = await request(app).get(`/api/v1/admin/users?q=${encodeURIComponent(student.phone.slice(-6))}`).set(admin.auth);
    expect((byPhone.body.data as { id: string }[]).map((u) => u.id)).toContain(student.id);
  });

  it('deactivation revokes every session immediately', async () => {
    const student = await createStudent();
    const res = await request(app).post(`/api/v1/admin/users/${student.id}/deactivate`).set(admin.auth).send({ reason: 'Abusive behaviour' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ isActive: false });
    expect(res.body.data.deactivatedAt).not.toBeNull();

    const session = await prisma.authSession.findUniqueOrThrow({ where: { id: student.sessionId } });
    expect(session).toMatchObject({ revokeReason: 'user_deactivated', updatedBy: admin.id });

    const again = await request(app).post(`/api/v1/admin/users/${student.id}/deactivate`).set(admin.auth).send({ reason: 'twice' });
    expect(again.status).toBe(409);

    await request(app).post(`/api/v1/admin/users/${student.id}/activate`).set(admin.auth).send({ reason: 'Appeal accepted' }).expect(200);
  });

  it('prevents an admin from deactivating themselves', async () => {
    const res = await request(app).post(`/api/v1/admin/users/${admin.id}/deactivate`).set(admin.auth).send({ reason: 'oops' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SELF_ACTION_FORBIDDEN');
  });
});

describe('admin · dashboard and audit', () => {
  it('summarises queues and money', async () => {
    await createOwner('pending');
    await createOwnerWithConfirmedBookings([100_000n]);
    const res = await request(app).get('/api/v1/admin/dashboard').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.attention).toMatchObject({ ownersPendingReview: 1, commissionNotConfigured: true, overdueVerifications: 0 });
    expect(res.body.data.money).toEqual({
      grossPaise: 100_000,
      commissionAccruedPaise: 10_000,
      ownerNetPaise: 90_000,
      commissionSettledPaise: 0,
      commissionOutstandingPaise: 10_000,
    });
    expect(res.body.data.bookings.confirmed).toBe(1);
  });

  it('lists audit entries filtered by entity', async () => {
    const owner = await createOwner('pending');
    await request(app).post(`/api/v1/admin/owners/${owner.id}/approve`).set(admin.auth).send({}).expect(200);
    await request(app).patch('/api/v1/admin/settings').set(admin.auth).send({ maxAdvanceDays: 45, reason: 'Exam season' }).expect(200);

    const res = await request(app).get(`/api/v1/admin/audit-logs?entityType=owner&entityId=${owner.id}`).set(admin.auth);
    expect(res.body.meta.total).toBe(1);
    expect(res.body.data[0]).toMatchObject({ action: 'owner.approve', createdBy: admin.id, actorRole: 'admin' });
    expect(res.body.data[0].requestId).toBeTruthy();
  });
});
