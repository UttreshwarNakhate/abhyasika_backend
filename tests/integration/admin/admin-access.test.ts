import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { createAdmin, createStudent, createUser, resetDatabase } from '../helpers/factories.js';

const app = createApp();
const DASHBOARD = '/api/v1/admin/dashboard';

beforeEach(resetDatabase);
afterAll(disconnectDatabase);

describe('admin surface access control', () => {
  it('rejects requests without a valid token', async () => {
    expect((await request(app).get(DASHBOARD)).status).toBe(401);
    expect((await request(app).get(DASHBOARD).set('Authorization', 'Bearer not.a.token')).status).toBe(401);
  });

  it('rejects authenticated non-admins with 403', async () => {
    const student = await createStudent();
    const res = await request(app).get(DASHBOARD).set(student.auth);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('allows admins', async () => {
    const admin = await createAdmin();
    expect((await request(app).get(DASHBOARD).set(admin.auth)).status).toBe(200);
  });

  it('stops accepting a token as soon as its session is revoked', async () => {
    const admin = await createAdmin();
    await prisma.authSession.update({ where: { id: admin.sessionId }, data: { revokedAt: new Date(), revokeReason: 'logout' } });
    expect((await request(app).get(DASHBOARD).set(admin.auth)).status).toBe(401);
  });

  it('stops accepting a token as soon as the user is deactivated', async () => {
    const admin = await createAdmin();
    await prisma.user.update({ where: { id: admin.id }, data: { isActive: false, deactivatedAt: new Date() } });
    expect((await request(app).get(DASHBOARD).set(admin.auth)).status).toBe(401);
  });

  it('applies role revocation immediately (roles are not trusted from the token)', async () => {
    const user = await createUser(['student', 'admin']);
    expect((await request(app).get(DASHBOARD).set(user.auth)).status).toBe(200);
    await prisma.userRole.delete({ where: { userId_roleCode: { userId: user.id, roleCode: 'admin' } } });
    expect((await request(app).get(DASHBOARD).set(user.auth)).status).toBe(403);
  });

  it('documents every admin route in OpenAPI with bearer auth', async () => {
    const res = await request(app).get('/docs/openapi.json');
    const paths = Object.keys(res.body.paths as object).filter((p) => p.startsWith('/api/v1/admin'));
    expect(paths.length).toBeGreaterThanOrEqual(18);
    expect(res.body.paths['/api/v1/admin/owners/{ownerId}/approve'].post.security).toEqual([{ bearerAuth: [] }]);
    expect(res.body.components.securitySchemes.bearerAuth.scheme).toBe('bearer');
  });
});
