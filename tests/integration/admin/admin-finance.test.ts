import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../../src/app.js';
import { disconnectDatabase, prisma } from '../../../src/db/prisma.js';
import { createAdmin, createOwner, createOwnerWithConfirmedBookings, resetDatabase, type TestUser } from '../helpers/factories.js';

const app = createApp();
let admin: TestUser;
const SETTLEMENTS = '/api/v1/admin/finance/settlements';

function settle(body: object, key: string) {
  return request(app).post(SETTLEMENTS).set(admin.auth).set('Idempotency-Key', key).send(body);
}

beforeEach(async () => {
  await resetDatabase();
  admin = await createAdmin();
});
afterAll(disconnectDatabase);

describe('admin · finance balances', () => {
  it('computes commission receivable from confirmed bookings', async () => {
    // 1000.00 + 500.00 at 10% → commission 150.00
    const { owner } = await createOwnerWithConfirmedBookings([100_000n, 50_000n]);
    await createOwner('approved', 'Zero Library');

    const res = await request(app).get('/api/v1/admin/finance/owners').set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.meta.total).toBe(2);
    expect(res.body.data[0]).toMatchObject({
      ownerId: owner.id,
      confirmedBookings: 2,
      grossPaise: 150_000,
      commissionAccruedPaise: 15_000,
      ownerNetPaise: 135_000,
      settledPaise: 0,
      outstandingPaise: 15_000,
    });

    const outstandingOnly = await request(app).get('/api/v1/admin/finance/owners?onlyOutstanding=true').set(admin.auth);
    expect(outstandingOnly.body.meta.total).toBe(1);
  });
});

describe('admin · settlements', () => {
  it('records a payment, reduces outstanding and is idempotent on replay', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    const body = { entryType: 'payment', ownerId: owner.id, amountPaise: 6_000, paidOn: '2027-03-01', method: 'upi', reference: 'utr123456' };

    const first = await settle(body, 'settle-key-0001');
    expect(first.status).toBe(201);
    expect(first.body.data.entry).toMatchObject({ entryType: 'payment', amountPaise: 6000, reference: 'UTR123456', paidOn: '2027-03-01', createdBy: admin.id });
    expect(first.body.data.entry.idempotencyKey).toBeUndefined();
    expect(first.body.data.balance).toMatchObject({ commissionAccruedPaise: 10_000, settledPaise: 6_000, outstandingPaise: 4_000 });

    const replay = await settle(body, 'settle-key-0001');
    expect(replay.status).toBe(200);
    expect(replay.body.data).toMatchObject({ replayed: true, entry: { id: first.body.data.entry.id } });
    expect(await prisma.payout.count()).toBe(1);
  });

  it('rejects reuse of an Idempotency-Key for a different request', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    await settle({ entryType: 'payment', ownerId: owner.id, amountPaise: 1_000, paidOn: '2027-03-01', method: 'cash' }, 'settle-key-0002').expect(201);
    const res = await settle({ entryType: 'payment', ownerId: owner.id, amountPaise: 2_000, paidOn: '2027-03-01', method: 'cash' }, 'settle-key-0002');
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('requires an Idempotency-Key', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    const res = await request(app)
      .post(SETTLEMENTS)
      .set(admin.auth)
      .send({ entryType: 'payment', ownerId: owner.id, amountPaise: 1_000, paidOn: '2027-03-01', method: 'cash' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('never lets settlements exceed what is owed', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]); // owes 10_000
    const res = await settle({ entryType: 'payment', ownerId: owner.id, amountPaise: 10_001, paidOn: '2027-03-01', method: 'upi' }, 'settle-key-0003');
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'SETTLEMENT_EXCEEDS_OUTSTANDING', details: { outstandingPaise: 10_000 } });
  });

  it('rejects a bank reference that was already recorded', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    const body = { entryType: 'payment', ownerId: owner.id, amountPaise: 1_000, paidOn: '2027-03-01', method: 'bank_transfer', reference: 'NEFT0001' };
    await settle(body, 'settle-key-0004').expect(201);
    const dup = await settle({ ...body, amountPaise: 2_000 }, 'settle-key-0005');
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('SETTLEMENT_ALREADY_RECORDED');
  });

  it('records signed adjustments with a mandatory note', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    const res = await settle({ entryType: 'adjustment', ownerId: owner.id, amountPaise: 2_500, note: 'Launch waiver' }, 'settle-key-0006');
    expect(res.status).toBe(201);
    expect(res.body.data.balance.outstandingPaise).toBe(7_500);
  });

  it('serialises concurrent settlements so the total never exceeds the balance', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]); // owes 10_000
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        settle({ entryType: 'payment', ownerId: owner.id, amountPaise: 4_000, paidOn: '2027-03-01', method: 'upi' }, `concurrent-key-${i}0`),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(2);
    expect(results.filter((r) => r.status === 422)).toHaveLength(3);
    const total = await prisma.payout.aggregate({ _sum: { amountPaise: true } });
    expect(total._sum.amountPaise).toBe(8_000n);
  });
});

describe('admin · reversals and ledger', () => {
  async function recordPayment(ownerId: string, key: string) {
    const res = await settle({ entryType: 'payment', ownerId, amountPaise: 4_000, paidOn: '2027-03-01', method: 'upi' }, key);
    return res.body.data.entry.id as string;
  }

  it('reverses an entry once, restoring the balance', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    const payoutId = await recordPayment(owner.id, 'settle-key-0007');

    const reverse = () =>
      request(app).post(`${SETTLEMENTS}/${payoutId}/reverse`).set(admin.auth).set('Idempotency-Key', `reverse-${Math.random().toString(36).slice(2, 10)}`).send({ reason: 'Recorded against wrong owner' });

    const first = await reverse();
    expect(first.status).toBe(201);
    expect(first.body.data.entry).toMatchObject({ entryType: 'reversal', amountPaise: -4_000, reversesId: payoutId });
    expect(first.body.data.balance.outstandingPaise).toBe(10_000);

    const second = await reverse();
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('SETTLEMENT_ALREADY_REVERSED');

    const reversalOfReversal = await request(app)
      .post(`${SETTLEMENTS}/${first.body.data.entry.id}/reverse`)
      .set(admin.auth)
      .set('Idempotency-Key', 'reverse-the-reversal')
      .send({ reason: 'test' });
    expect(reversalOfReversal.body.error.code).toBe('SETTLEMENT_NOT_REVERSIBLE');
  });

  it('shows the ledger with balance, newest first', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    const payoutId = await recordPayment(owner.id, 'settle-key-0008');
    await request(app).post(`${SETTLEMENTS}/${payoutId}/reverse`).set(admin.auth).set('Idempotency-Key', 'reverse-key-0008').send({ reason: 'Bounced' });

    const res = await request(app).get(`/api/v1/admin/finance/owners/${owner.id}`).set(admin.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.balance.outstandingPaise).toBe(10_000);
    expect((res.body.data.entries as { entryType: string }[]).map((e) => e.entryType)).toEqual(['reversal', 'payment']);
    expect(res.body.data.entries[1].reversedById).toBe(res.body.data.entries[0].id);
    expect(res.body.meta.total).toBe(2);
  });

  it('is append-only at the database level', async () => {
    const { owner } = await createOwnerWithConfirmedBookings([100_000n]);
    const payoutId = await recordPayment(owner.id, 'settle-key-0009');
    await expect(prisma.payout.update({ where: { id: payoutId }, data: { amountPaise: 1n } })).rejects.toThrow(/not allowed/);
    await expect(prisma.payout.delete({ where: { id: payoutId } })).rejects.toThrow(/not allowed/);
  });
});
