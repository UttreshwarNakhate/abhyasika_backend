import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { grantAdminRole } from '../../../src/modules/users/admin-provisioning.service.js';
import { resetDatabase } from '../helpers/factories.js';
import { CapturingOtpSender, uniquePhone } from '../helpers/otp.js';

const sender = new CapturingOtpSender();
let clockOffsetMs = 0;
/** Tests move time forward instead of rewriting rows (created_at is immutable, CHECKs hold). */
const advance = (ms: number) => {
  clockOffsetMs += ms;
};
const app = createApp({ otpSender: sender, now: () => new Date(Date.now() + clockOffsetMs) });

interface Tokens {
  accessToken: string;
  refreshToken: string;
  user: { id: string; roles: string[] };
}

async function login(phone = uniquePhone()): Promise<Tokens> {
  advance(60_000); // past the resend cooldown for repeated logins of one phone
  await request(app).post('/api/v1/auth/otp/request').send({ phone }).expect(200);
  const res = await request(app).post('/api/v1/auth/otp/verify').send({ phone, code: sender.codeFor(phone) }).expect(200);
  return res.body.data as Tokens;
}

const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });
const refresh = (refreshToken: string) => request(app).post('/api/v1/auth/refresh').send({ refreshToken });
const me = (accessToken: string) => request(app).get('/api/v1/me').set(bearer(accessToken));

beforeEach(async () => {
  clockOffsetMs = 0;
  await resetDatabase();
});
afterAll(disconnectDatabase);

describe('POST /auth/refresh', () => {
  it('rotates the refresh token without breaking in-flight access tokens', async () => {
    const t1 = await login();
    const res = await refresh(t1.refreshToken);
    expect(res.status).toBe(200);
    const t2 = res.body.data as Tokens;
    expect(t2.refreshToken).not.toBe(t1.refreshToken);

    expect((await me(t2.accessToken)).status).toBe(200);
    expect((await me(t1.accessToken)).status).toBe(200); // same login, still valid
    expect((await refresh(t2.refreshToken)).status).toBe(200);
  });

  it('revokes the whole login when a rotated refresh token is reused', async () => {
    const t1 = await login();
    const t2 = (await refresh(t1.refreshToken)).body.data as Tokens;

    const reuse = await refresh(t1.refreshToken);
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('SESSION_REVOKED');

    // Attacker and victim are both logged out: the legitimate new tokens die too.
    expect((await refresh(t2.refreshToken)).body.error.code).toBe('SESSION_INVALID');
    expect((await me(t2.accessToken)).status).toBe(401);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'session.reuse_detected' } });
    expect(audit).toMatchObject({ entityId: t1.user.id, actorRole: 'system' });
  });

  it('rejects unknown and expired refresh tokens', async () => {
    expect((await refresh('x'.repeat(43))).body.error.code).toBe('SESSION_INVALID');
    const t = await login();
    advance(31 * 86_400_000); // refresh tokens live 30 days
    expect((await refresh(t.refreshToken)).status).toBe(401);
  });
});

describe('logout', () => {
  it('ends the current login: access and refresh tokens stop working', async () => {
    const t = await login();
    await request(app).post('/api/v1/auth/logout').set(bearer(t.accessToken)).expect(204);
    expect((await me(t.accessToken)).status).toBe(401);
    expect((await refresh(t.refreshToken)).status).toBe(401);
  });

  it('logout-all ends every login of the user, other users unaffected', async () => {
    const phone = uniquePhone();
    const phoneLogin = await login(phone);
    const laptopLogin = await login(phone);
    const someoneElse = await login();

    await request(app).post('/api/v1/auth/logout-all').set(bearer(phoneLogin.accessToken)).expect(204);
    expect((await me(phoneLogin.accessToken)).status).toBe(401);
    expect((await me(laptopLogin.accessToken)).status).toBe(401);
    expect((await me(someoneElse.accessToken)).status).toBe(200);
  });

  it('requires authentication', async () => {
    expect((await request(app).post('/api/v1/auth/logout')).status).toBe(401);
  });
});

describe('/me', () => {
  it('updates name and email; email is lower-cased and unique', async () => {
    const a = await login();
    const b = await login();

    const res = await request(app).patch('/api/v1/me').set(bearer(a.accessToken)).send({ name: '  Asha Patil ', email: 'Asha@Example.com' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ name: 'Asha Patil', email: 'asha@example.com', profileComplete: true, roles: ['student'] });

    const conflict = await request(app).patch('/api/v1/me').set(bearer(b.accessToken)).send({ email: 'ASHA@example.com' });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe('EMAIL_IN_USE');

    expect((await request(app).patch('/api/v1/me').set(bearer(a.accessToken)).send({})).status).toBe(400);
    expect((await request(app).patch('/api/v1/me').set(bearer(a.accessToken)).send({ roles: ['admin'] })).status).toBe(400);
  });

  it('registers device tokens, moving a token to its latest user', async () => {
    const a = await login();
    const b = await login();
    const token = 'fcm-token-'.padEnd(40, 'x');

    await request(app).post('/api/v1/me/device-tokens').set(bearer(a.accessToken)).send({ token, platform: 'android' }).expect(204);
    await request(app).post('/api/v1/me/device-tokens').set(bearer(b.accessToken)).send({ token, platform: 'android' }).expect(204);
    expect((await prisma.deviceToken.findUniqueOrThrow({ where: { token } })).userId).toBe(b.user.id);

    // A cannot remove B's token; B can.
    await request(app).delete('/api/v1/me/device-tokens').set(bearer(a.accessToken)).send({ token }).expect(204);
    expect(await prisma.deviceToken.count()).toBe(1);
    await request(app).delete('/api/v1/me/device-tokens').set(bearer(b.accessToken)).send({ token }).expect(204);
    expect(await prisma.deviceToken.count()).toBe(0);
  });
});

describe('admin provisioning (npm run admin:grant)', () => {
  it('grants admin by phone; the person then logs in by OTP and reaches the admin API', async () => {
    const phone = uniquePhone();
    const granted = await grantAdminRole(phone.slice(3), 'Platform Admin'); // 10-digit form is accepted
    expect(granted).toMatchObject({ phone, createdUser: true, alreadyAdmin: false });
    expect((await grantAdminRole(phone)).alreadyAdmin).toBe(true);

    const t = await login(phone);
    expect(t.user.roles.sort()).toEqual(['admin', 'student']);
    expect((await request(app).get('/api/v1/admin/dashboard').set(bearer(t.accessToken))).status).toBe(200);

    expect(await prisma.auditLog.count({ where: { action: 'role.granted', entityId: granted.userId } })).toBe(1);
  });

  it('never lets a normal login reach the admin API', async () => {
    const t = await login();
    expect((await request(app).get('/api/v1/admin/dashboard').set(bearer(t.accessToken))).status).toBe(403);
  });

  it('rejects invalid phone numbers', async () => {
    await expect(grantAdminRole('12345')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
