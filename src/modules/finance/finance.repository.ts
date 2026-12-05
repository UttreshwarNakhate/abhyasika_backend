import { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { toSkipTake, type PaginationQuery } from '../../shared/http/pagination.js';
import type { OwnerBalance } from './finance.rules.js';

interface BalanceSqlRow {
  confirmed_bookings: number;
  gross_paise: bigint;
  commission_accrued_paise: bigint;
  owner_net_paise: bigint;
  settled_paise: bigint;
}

function toBalance(r: BalanceSqlRow): OwnerBalance {
  return {
    confirmedBookings: r.confirmed_bookings,
    grossPaise: r.gross_paise,
    commissionAccruedPaise: r.commission_accrued_paise,
    ownerNetPaise: r.owner_net_paise,
    settledPaise: r.settled_paise,
    outstandingPaise: r.commission_accrued_paise - r.settled_paise,
  };
}

/** Locks the owner's profile row for the rest of the transaction; serialises ledger writes per owner. */
export async function lockOwner(tx: DbClient, ownerId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ user_id: string }[]>`
    SELECT user_id FROM owner_profiles WHERE user_id = ${ownerId}::uuid FOR UPDATE`;
  return rows.length === 1;
}

export async function getOwnerBalance(db: DbClient, ownerId: string): Promise<OwnerBalance> {
  const [row] = await db.$queryRaw<BalanceSqlRow[]>`
    SELECT
      COALESCE(b.confirmed_bookings, 0)::int          AS confirmed_bookings,
      COALESCE(b.gross, 0)::bigint                    AS gross_paise,
      COALESCE(b.commission, 0)::bigint               AS commission_accrued_paise,
      COALESCE(b.owner_net, 0)::bigint                AS owner_net_paise,
      COALESCE(s.settled, 0)::bigint                  AS settled_paise
    FROM (
      SELECT COUNT(*) AS confirmed_bookings, SUM(bk.amount_paise) AS gross,
             SUM(bk.commission_paise) AS commission, SUM(bk.owner_amount_paise) AS owner_net
      FROM bookings bk JOIN libraries l ON l.id = bk.library_id
      WHERE l.owner_id = ${ownerId}::uuid AND bk.status = 'confirmed'
    ) b
    CROSS JOIN (
      SELECT SUM(p.amount_paise) AS settled
      FROM payouts p
      WHERE p.owner_id = ${ownerId}::uuid AND p.direction = 'owner_to_platform'
    ) s`;
  return toBalance(row as BalanceSqlRow);
}

export interface OwnerBalanceListRow extends OwnerBalance {
  ownerId: string;
  businessName: string;
  ownerStatus: string;
  ownerName: string | null;
  phone: string;
}

export async function listOwnerBalances(
  db: DbClient,
  filters: { q?: string | undefined; onlyOutstanding?: boolean | undefined },
  page: PaginationQuery,
): Promise<{ items: OwnerBalanceListRow[]; total: number }> {
  const conditions: Prisma.Sql[] = [];
  if (filters.q !== undefined) {
    const like = `%${filters.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(Prisma.sql`(op.business_name ILIKE ${like} OR u.name ILIKE ${like} OR u.phone LIKE ${like})`);
  }
  if (filters.onlyOutstanding === true) {
    conditions.push(Prisma.sql`COALESCE(acc.commission, 0) - COALESCE(st.settled, 0) > 0`);
  }
  const where = conditions.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conditions, ' AND ')}` : Prisma.empty;
  const { skip, take } = toSkipTake(page);

  const base = Prisma.sql`
    FROM owner_profiles op
    JOIN users u ON u.id = op.user_id
    LEFT JOIN (
      SELECT l.owner_id, COUNT(*) AS confirmed, SUM(b.amount_paise) AS gross,
             SUM(b.commission_paise) AS commission, SUM(b.owner_amount_paise) AS owner_net
      FROM bookings b JOIN libraries l ON l.id = b.library_id
      WHERE b.status = 'confirmed'
      GROUP BY l.owner_id
    ) acc ON acc.owner_id = op.user_id
    LEFT JOIN (
      SELECT owner_id, SUM(amount_paise) AS settled
      FROM payouts WHERE direction = 'owner_to_platform'
      GROUP BY owner_id
    ) st ON st.owner_id = op.user_id
    ${where}`;

  const [rows, counted] = await Promise.all([
    db.$queryRaw<(BalanceSqlRow & { owner_id: string; business_name: string; owner_status: string; owner_name: string | null; phone: string })[]>`
      SELECT op.user_id AS owner_id, op.business_name, op.status::text AS owner_status, u.name AS owner_name, u.phone,
             COALESCE(acc.confirmed, 0)::int         AS confirmed_bookings,
             COALESCE(acc.gross, 0)::bigint          AS gross_paise,
             COALESCE(acc.commission, 0)::bigint     AS commission_accrued_paise,
             COALESCE(acc.owner_net, 0)::bigint      AS owner_net_paise,
             COALESCE(st.settled, 0)::bigint         AS settled_paise
      ${base}
      ORDER BY (COALESCE(acc.commission, 0) - COALESCE(st.settled, 0)) DESC, op.business_name ASC
      LIMIT ${take} OFFSET ${skip}`,
    db.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS total ${base}`,
  ]);

  return {
    items: rows.map((r) => ({
      ownerId: r.owner_id,
      businessName: r.business_name,
      ownerStatus: r.owner_status,
      ownerName: r.owner_name,
      phone: r.phone,
      ...toBalance(r),
    })),
    total: counted[0]?.total ?? 0,
  };
}

const payoutSelect = {
  id: true,
  ownerId: true,
  direction: true,
  entryType: true,
  amountPaise: true,
  method: true,
  reference: true,
  paidOn: true,
  note: true,
  reversesId: true,
  idempotencyKey: true,
  createdBy: true,
  createdAt: true,
  reversedBy: { select: { id: true, createdAt: true } },
} satisfies Prisma.PayoutSelect;

export type PayoutRow = Prisma.PayoutGetPayload<{ select: typeof payoutSelect }>;

export async function listLedgerEntries(db: DbClient, ownerId: string, page: PaginationQuery) {
  const where = { ownerId };
  const [items, total] = await Promise.all([
    db.payout.findMany({ where, select: payoutSelect, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
    db.payout.count({ where }),
  ]);
  return { items, total };
}

export async function findPayout(db: DbClient, payoutId: string): Promise<PayoutRow | null> {
  return db.payout.findUnique({ where: { id: payoutId }, select: payoutSelect });
}

export async function findPayoutByIdempotencyKey(db: DbClient, idempotencyKey: string): Promise<PayoutRow | null> {
  return db.payout.findUnique({ where: { idempotencyKey }, select: payoutSelect });
}

export async function paymentReferenceExists(db: DbClient, reference: string): Promise<boolean> {
  const found = await db.payout.findFirst({
    where: { direction: 'owner_to_platform', entryType: 'payment', reference },
    select: { id: true },
  });
  return found !== null;
}

export async function insertPayout(db: DbClient, data: Prisma.PayoutUncheckedCreateInput): Promise<PayoutRow> {
  return db.payout.create({ data, select: payoutSelect });
}
