import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { createAdmin, createOwner, createStudent, resetDatabase } from '../helpers/factories.js';

const app = createApp();
const BASE = '/api/v1/owner';

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

describe('owner registration', () => {
  it('lets any logged-in user apply; the owner role works immediately on the same token', async () => {
    const student = await createStudent();
    const res = await request(app).post(`${BASE}/register`).set(student.auth).send({ businessName: '  Shanti Abhyasika ' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ userId: student.id, businessName: 'Shanti Abhyasika', status: 'pending', library: null });

    const roles = await prisma.userRole.findMany({ where: { userId: student.id }, select: { roleCode: true } });
    expect(roles.map((r) => r.roleCode).sort()).toEqual(['owner', 'student']);
    expect(await prisma.auditLog.count({ where: { action: 'owner.registered', entityId: student.id, createdBy: student.id } })).toBe(1);

    await request(app).get(`${BASE}/profile`).set(student.auth).expect(200);
  });

  it('refuses a second registration but lets a rejected owner apply again', async () => {
    const pending = await createOwner('pending');
    const dup = await request(app).post(`${BASE}/register`).set(pending.auth).send({ businessName: 'Again' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toMatchObject({ code: 'OWNER_ALREADY_REGISTERED', details: { status: 'pending' } });

    const rejected = await createOwner('rejected');
    const res = await request(app).post(`${BASE}/register`).set(rejected.auth).send({ businessName: 'Shanti Study Hub' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'pending', rejectionReason: null, businessName: 'Shanti Study Hub' });
    expect(await prisma.auditLog.count({ where: { action: 'owner.reapplied', entityId: rejected.id } })).toBe(1);
  });

  it('creates exactly one profile under parallel registrations', async () => {
    const student = await createStudent();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => request(app).post(`${BASE}/register`).set(student.auth).send({ businessName: 'Race Library' })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'OWNER_ALREADY_REGISTERED')).toBe(true);
    expect(await prisma.ownerProfile.count({ where: { userId: student.id } })).toBe(1);
  });

  it('validates the body and rejects unknown fields', async () => {
    const student = await createStudent();
    await request(app).post(`${BASE}/register`).set(student.auth).send({ businessName: 'X' }).expect(400);
    const res = await request(app).post(`${BASE}/register`).set(student.auth).send({ businessName: 'Valid Name', status: 'approved' });
    expect(res.status).toBe(400);
    expect(await prisma.ownerProfile.count()).toBe(0);
  });
});

describe('access control on the owner surface', () => {
  it('requires login everywhere and the owner role beyond registration', async () => {
    await request(app).post(`${BASE}/register`).send({ businessName: 'Anon' }).expect(401);
    await request(app).get(`${BASE}/profile`).expect(401);

    const student = await createStudent();
    const forbidden = await request(app).get(`${BASE}/profile`).set(student.auth);
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');

    const admin = await createAdmin();
    await request(app).get(`${BASE}/libraries`).set(admin.auth).expect(403);
  });
});

describe('owner profile', () => {
  it('updates the business name with an audit record', async () => {
    const owner = await createOwner('approved');
    const res = await request(app).patch(`${BASE}/profile`).set(owner.auth).send({ businessName: 'Shanti Study Centre' });
    expect(res.status).toBe(200);
    expect(res.body.data.businessName).toBe('Shanti Study Centre');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'owner.profile_updated', entityId: owner.id } });
    expect(audit).toMatchObject({ before: { businessName: 'Shanti Abhyasika' }, after: { businessName: 'Shanti Study Centre' }, actorRole: 'owner' });
  });

  it('lets a suspended owner read but not change the profile', async () => {
    const owner = await createOwner('suspended');
    await request(app).get(`${BASE}/profile`).set(owner.auth).expect(200);
    const res = await request(app).patch(`${BASE}/profile`).set(owner.auth).send({ businessName: 'New Name' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('OWNER_SUSPENDED');
  });
});
