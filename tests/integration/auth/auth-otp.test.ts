import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { resetDatabase } from '../helpers/factories.js';
import { CapturingOtpSender, uniquePhone } from '../helpers/otp.js';

const sender = new CapturingOtpSender();
let clockOffsetMs = 0;
/** Tests move time forward instead of rewriting rows (created_at is immutable, CHECKs hold). */
const advance = (ms: number) => {
  clockOffsetMs += ms;
};
const app = createApp({ otpSender: sender, now: () => new Date(Date.now() + clockOffsetMs) });

const requestOtp = (phone: string) => request(app).post('/api/v1/auth/otp/request').send({ phone });
const verifyOtp = (phone: string, code: string) => request(app).post('/api/v1/auth/otp/verify').send({ phone, code });

async function login(phone = uniquePhone()) {
  await requestOtp(phone).expect(200);
  const res = await verifyOtp(phone, sender.codeFor(phone)).expect(200);
  return res.body.data as { accessToken: string; refreshToken: string; isNewUser: boolean; user: { id: string; roles: string[] } };
}

/** Inserts OTP rows directly (e.g. to simulate earlier requests inside the rate-limit window). */
async function seedOtps(count: number, data: { phone?: (i: number) => string; requestIp?: string; minutesAgo: number }) {
  await prisma.otpCode.createMany({
    data: Array.from({ length: count }, (_, i) => ({
      phone: data.phone?.(i) ?? uniquePhone(),
      codeHash: 'x'.repeat(64),
      expiresAt: new Date(Date.now() + 60_000),
      requestIp: data.requestIp ?? null,
      createdAt: new Date(Date.now() - data.minutesAgo * 60_000),
    })),
  });
}

beforeEach(async () => {
  clockOffsetMs = 0;
  await resetDatabase();
});
afterAll(disconnectDatabase);

describe('POST /auth/otp/request', () => {
  it('sends a 6-digit OTP and stores only an HMAC of it', async () => {
    const phone = uniquePhone();
    const res = await requestOtp(phone);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ expiresInSeconds: 300, retryAfterSeconds: 30 });

    const code = sender.codeFor(phone);
    expect(code).toMatch(/^\d{6}$/);
    const row = await prisma.otpCode.findFirstOrThrow({ where: { phone } });
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.codeHash).not.toContain(code);
    expect(row.requestIp).toBeTruthy();
  });

  it('normalises the phone number and rejects invalid ones', async () => {
    const phone = uniquePhone();
    await requestOtp(`${phone.slice(3, 8)} ${phone.slice(8)}`).expect(200); // "97xxx xxxxx"
    expect(await prisma.otpCode.count({ where: { phone } })).toBe(1);

    const bad = await requestOtp('12345');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('enforces the resend cooldown with Retry-After', async () => {
    const phone = uniquePhone();
    await requestOtp(phone).expect(200);
    const res = await requestOtp(phone);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('OTP_RATE_LIMITED');
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(30);
  });

  it('caps OTPs per phone per hour', async () => {
    const phone = uniquePhone();
    await seedOtps(5, { phone: () => phone, minutesAgo: 10 });
    const res = await requestOtp(phone);
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(40 * 60); // oldest frees up in ~50 min
  });

  it('caps OTPs per IP per hour across different phones', async () => {
    const first = await requestOtp(uniquePhone()).expect(200);
    expect(first.status).toBe(200);
    const ip = (await prisma.otpCode.findFirstOrThrow()).requestIp;
    await seedOtps(29, { requestIp: ip!, minutesAgo: 5 });
    const res = await requestOtp(uniquePhone());
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('OTP_RATE_LIMITED');
  });

  it('returns 503 when the provider fails', async () => {
    sender.failNext = true;
    const res = await requestOtp(uniquePhone());
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('OTP_DELIVERY_FAILED');
  });
});

describe('POST /auth/otp/verify', () => {
  it('creates a student account on first login and returns tokens', async () => {
    const phone = uniquePhone();
    await requestOtp(phone).expect(200);
    const res = await verifyOtp(phone, sender.codeFor(phone));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      tokenType: 'Bearer',
      accessTokenExpiresIn: 900,
      isNewUser: true,
      user: { phone, roles: ['student'], name: null, profileComplete: false },
    });
    expect(res.body.data.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const me = await request(app).get('/api/v1/me').set('Authorization', `Bearer ${res.body.data.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.phone).toBe(phone);

    // Refresh tokens are stored hashed only.
    const stored = await prisma.authSession.findFirstOrThrow({ where: { userId: res.body.data.user.id } });
    expect(stored.refreshTokenHash).not.toBe(res.body.data.refreshToken);
  });

  it('logs an existing user in without creating a new account', async () => {
    const phone = uniquePhone();
    const first = await login(phone);
    advance(60_000); // past the resend cooldown
    const second = await login(phone);
    expect(second.isNewUser).toBe(false);
    expect(second.user.id).toBe(first.user.id);
    expect(await prisma.user.count({ where: { phone } })).toBe(1);
  });

  it('counts wrong attempts and locks the OTP after the limit, even for the right code', async () => {
    const phone = uniquePhone();
    await requestOtp(phone).expect(200);
    const code = sender.codeFor(phone);
    const wrong = code === '000000' ? '111111' : '000000';

    const first = await verifyOtp(phone, wrong);
    expect(first.status).toBe(400);
    expect(first.body.error).toMatchObject({ code: 'OTP_INVALID', details: { attemptsRemaining: 4 } });
    expect((await prisma.otpCode.findFirstOrThrow({ where: { phone } })).attempts).toBe(1);

    for (let i = 0; i < 4; i += 1) await verifyOtp(phone, wrong);
    const locked = await verifyOtp(phone, code);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('OTP_ATTEMPTS_EXCEEDED');
  });

  it('accepts an OTP only once', async () => {
    const phone = uniquePhone();
    await requestOtp(phone).expect(200);
    const code = sender.codeFor(phone);
    await verifyOtp(phone, code).expect(200);
    const replay = await verifyOtp(phone, code);
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe('OTP_EXPIRED');
  });

  it('rejects an expired OTP', async () => {
    const phone = uniquePhone();
    await requestOtp(phone).expect(200);
    advance(301_000); // OTP lifetime is 300 s
    const res = await verifyOtp(phone, sender.codeFor(phone));
    expect(res.body.error.code).toBe('OTP_EXPIRED');
  });

  it('lets exactly one of two parallel verifications use the OTP', async () => {
    const phone = uniquePhone();
    await requestOtp(phone).expect(200);
    const code = sender.codeFor(phone);
    const statuses = (await Promise.all([verifyOtp(phone, code), verifyOtp(phone, code)])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 400]);
    expect(await prisma.user.count({ where: { phone } })).toBe(1);
    expect(await prisma.authSession.count()).toBe(1);
  });

  it('refuses deactivated accounts', async () => {
    const phone = uniquePhone();
    await login(phone);
    await prisma.user.update({ where: { phone }, data: { isActive: false, deactivatedAt: new Date() } });
    advance(60_000);
    await requestOtp(phone).expect(200);
    const res = await verifyOtp(phone, sender.codeFor(phone));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_DISABLED');
  });
});

describe('OpenAPI', () => {
  it('documents login endpoints as public and account endpoints as authenticated', async () => {
    const res = await request(app).get('/docs/openapi.json');
    expect(res.body.paths['/api/v1/auth/otp/request'].post.security).toEqual([]);
    expect(res.body.paths['/api/v1/auth/logout'].post.security).toEqual([{ bearerAuth: [] }]);
    expect(res.body.paths['/api/v1/me'].get.security).toEqual([{ bearerAuth: [] }]);
  });
});
