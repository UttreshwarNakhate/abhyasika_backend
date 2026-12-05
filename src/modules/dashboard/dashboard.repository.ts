import type { DbClient } from '../../db/transaction.js';

function countsBy<K extends string>(rows: { key: K; count: number }[]): Record<string, number> {
  return Object.fromEntries(rows.map((r) => [r.key, r.count]));
}

export async function loadAdminStats(db: DbClient, overdueBefore: Date) {
  const [roles, owners, libraries, bookings, payments, overdueVerifications, bookingsNeedingResolution, money] = await Promise.all([
    db.userRole.groupBy({ by: ['roleCode'], _count: { _all: true } }),
    db.ownerProfile.groupBy({ by: ['status'], _count: { _all: true } }),
    db.library.groupBy({ by: ['status'], _count: { _all: true } }),
    db.booking.groupBy({ by: ['status'], _count: { _all: true } }),
    db.payment.groupBy({ by: ['status'], _count: { _all: true } }),
    db.payment.count({ where: { status: 'awaiting_verification', submittedAt: { lt: overdueBefore } } }),
    db.booking.count({ where: { resolutionRequiredAt: { not: null }, resolvedAt: null } }),
    db.$queryRaw<{ gross: bigint; commission: bigint; owner_net: bigint; settled: bigint }[]>`
      SELECT
        COALESCE((SELECT SUM(amount_paise)       FROM bookings WHERE status = 'confirmed'), 0)::bigint AS gross,
        COALESCE((SELECT SUM(commission_paise)   FROM bookings WHERE status = 'confirmed'), 0)::bigint AS commission,
        COALESCE((SELECT SUM(owner_amount_paise) FROM bookings WHERE status = 'confirmed'), 0)::bigint AS owner_net,
        COALESCE((SELECT SUM(amount_paise) FROM payouts WHERE direction = 'owner_to_platform'), 0)::bigint AS settled`,
  ]);

  return {
    usersByRole: countsBy(roles.map((r) => ({ key: r.roleCode, count: r._count._all }))),
    ownersByStatus: countsBy(owners.map((r) => ({ key: r.status, count: r._count._all }))),
    librariesByStatus: countsBy(libraries.map((r) => ({ key: r.status, count: r._count._all }))),
    bookingsByStatus: countsBy(bookings.map((r) => ({ key: r.status, count: r._count._all }))),
    paymentsByStatus: countsBy(payments.map((r) => ({ key: r.status, count: r._count._all }))),
    overdueVerifications,
    bookingsNeedingResolution,
    money: money[0] ?? { gross: 0n, commission: 0n, owner_net: 0n, settled: 0n },
  };
}
