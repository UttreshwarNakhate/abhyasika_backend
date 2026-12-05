import { prisma } from '../../db/prisma.js';
import { getViolatedConstraint, withTransaction } from '../../db/transaction.js';
import { AppError } from '../../shared/errors/app-error.js';
import { pageMeta, type PaginationQuery } from '../../shared/http/pagination.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { parseDateOnly, toDateOnly } from '../../shared/utils/format.js';
import { recordAudit } from '../audit/audit.service.js';
import { createNotification } from '../notifications/notification.repository.js';
import { findOwner } from '../owners/owner.repository.js';
import {
  findPayout,
  findPayoutByIdempotencyKey,
  getOwnerBalance,
  insertPayout,
  listLedgerEntries,
  listOwnerBalances as listOwnerBalanceRows,
  lockOwner,
  paymentReferenceExists,
  type PayoutRow,
} from './finance.repository.js';
import { assertOutstandingStaysNonNegative } from './finance.rules.js';
import type { ListOwnerBalancesQuery, RecordSettlementBody } from './finance.schema.js';

export interface LedgerWriteResult {
  entry: ReturnType<typeof toPayoutDto>;
  balance: Awaited<ReturnType<typeof getOwnerBalance>>;
  /** True when the Idempotency-Key matched an earlier identical request. */
  replayed: boolean;
}

export function toPayoutDto(row: PayoutRow) {
  const { reversedBy, idempotencyKey: _idempotencyKey, ...rest } = row; // internal key not exposed
  return { ...rest, paidOn: toDateOnly(row.paidOn), reversedById: reversedBy?.id ?? null };
}

function rupees(paise: bigint): string {
  return `₹${(Number(paise) / 100).toFixed(2)}`;
}

export async function listOwnerBalances(query: ListOwnerBalancesQuery) {
  const { page, limit, ...filters } = query;
  const { items, total } = await listOwnerBalanceRows(prisma, filters, { page, limit });
  return { items, meta: pageMeta({ page, limit }, total) };
}

export async function getOwnerLedger(ownerId: string, page: PaginationQuery) {
  const owner = await findOwner(prisma, ownerId);
  if (owner === null) throw new AppError('NOT_FOUND', { message: 'Owner not found' });
  const [balance, { items, total }] = await Promise.all([
    getOwnerBalance(prisma, ownerId),
    listLedgerEntries(prisma, ownerId, page),
  ]);
  return {
    owner: { ownerId, businessName: owner.businessName, status: owner.status, name: owner.user.name, phone: owner.user.phone },
    balance,
    entries: items.map(toPayoutDto),
    meta: pageMeta(page, total),
  };
}

function isSameSettlement(existing: PayoutRow, input: RecordSettlementBody): boolean {
  return (
    existing.ownerId === input.ownerId &&
    existing.entryType === input.entryType &&
    existing.amountPaise === BigInt(input.amountPaise) &&
    (input.entryType !== 'payment' ||
      (existing.reference === (input.reference ?? null) && toDateOnly(existing.paidOn) === input.paidOn))
  );
}

/** Maps constraint violations that can still occur under concurrency to domain errors. */
function translateLedgerError(err: unknown): never {
  const constraint = getViolatedConstraint(err);
  if (constraint === 'payouts_reference_unique') throw new AppError('SETTLEMENT_ALREADY_RECORDED', { cause: err });
  if (constraint?.includes('idempotency_key') === true) throw new AppError('IDEMPOTENCY_KEY_REUSED', { cause: err });
  if (constraint?.includes('reverses_id') === true) throw new AppError('SETTLEMENT_ALREADY_REVERSED', { cause: err });
  throw err;
}

/**
 * Records commission received from an owner (payment) or a correction (adjustment).
 * Serialised per owner by a row lock; idempotent by Idempotency-Key.
 */
export async function recordSettlement(ctx: RequestContext, idempotencyKey: string, input: RecordSettlementBody): Promise<LedgerWriteResult> {
  try {
    return await withTransaction(async (tx) => {
      if (!(await lockOwner(tx, input.ownerId))) throw new AppError('NOT_FOUND', { message: 'Owner not found' });

      const existing = await findPayoutByIdempotencyKey(tx, idempotencyKey);
      if (existing !== null) {
        if (!isSameSettlement(existing, input)) throw new AppError('IDEMPOTENCY_KEY_REUSED');
        return { entry: toPayoutDto(existing), balance: await getOwnerBalance(tx, input.ownerId), replayed: true };
      }

      if (input.entryType === 'payment' && input.reference !== undefined && (await paymentReferenceExists(tx, input.reference))) {
        throw new AppError('SETTLEMENT_ALREADY_RECORDED', { details: { reference: input.reference } });
      }

      const amount = BigInt(input.amountPaise);
      assertOutstandingStaysNonNegative(await getOwnerBalance(tx, input.ownerId), amount);

      const entry = await insertPayout(tx, {
        ownerId: input.ownerId,
        direction: 'owner_to_platform',
        entryType: input.entryType,
        amountPaise: amount,
        method: input.entryType === 'payment' ? input.method : null,
        reference: input.entryType === 'payment' ? (input.reference ?? null) : null,
        paidOn: input.entryType === 'payment' ? parseDateOnly(input.paidOn) : null,
        note: input.note ?? null,
        idempotencyKey,
        createdBy: ctx.actor.userId,
        updatedBy: ctx.actor.userId,
      });

      await recordAudit(tx, ctx, {
        action: `payout.${input.entryType}_recorded`,
        entityType: 'payout',
        entityId: entry.id,
        after: toPayoutDto(entry),
        reason: input.note ?? null,
      });
      await createNotification(tx, {
        userId: input.ownerId,
        type: 'settlement_recorded',
        title: input.entryType === 'payment' ? 'Commission payment recorded' : 'Account adjustment recorded',
        body:
          input.entryType === 'payment'
            ? `We have recorded your commission payment of ${rupees(amount)}.`
            : `An adjustment of ${rupees(amount)} was applied to your account: ${input.note}`,
        data: { payoutId: entry.id },
        createdBy: ctx.actor.userId,
      });

      return { entry: toPayoutDto(entry), balance: await getOwnerBalance(tx, input.ownerId), replayed: false };
    });
  } catch (err) {
    translateLedgerError(err);
  }
}

/**
 * Cancels exactly one earlier entry with an equal and opposite entry (the ledger is
 * append-only; nothing is edited or deleted). The DB trigger re-validates the reversal.
 */
export async function reverseSettlement(ctx: RequestContext, idempotencyKey: string, payoutId: string, reason: string): Promise<LedgerWriteResult> {
  try {
    return await withTransaction(async (tx) => {
      const original = await findPayout(tx, payoutId);
      if (original === null) throw new AppError('NOT_FOUND', { message: 'Settlement entry not found' });
      await lockOwner(tx, original.ownerId);

      const existing = await findPayoutByIdempotencyKey(tx, idempotencyKey);
      if (existing !== null) {
        if (existing.reversesId !== payoutId) throw new AppError('IDEMPOTENCY_KEY_REUSED');
        return { entry: toPayoutDto(existing), balance: await getOwnerBalance(tx, original.ownerId), replayed: true };
      }

      if (original.entryType === 'reversal') throw new AppError('SETTLEMENT_NOT_REVERSIBLE');
      // Re-read under the owner lock: a concurrent reversal would be visible now.
      const current = await findPayout(tx, payoutId);
      if (current?.reversedBy !== null) throw new AppError('SETTLEMENT_ALREADY_REVERSED');

      const amount = -original.amountPaise;
      assertOutstandingStaysNonNegative(await getOwnerBalance(tx, original.ownerId), amount);

      const entry = await insertPayout(tx, {
        ownerId: original.ownerId,
        direction: original.direction,
        entryType: 'reversal',
        amountPaise: amount,
        reversesId: payoutId,
        note: reason,
        idempotencyKey,
        createdBy: ctx.actor.userId,
        updatedBy: ctx.actor.userId,
      });

      await recordAudit(tx, ctx, {
        action: 'payout.reversed',
        entityType: 'payout',
        entityId: payoutId,
        before: toPayoutDto(original),
        after: toPayoutDto(entry),
        reason,
      });

      return { entry: toPayoutDto(entry), balance: await getOwnerBalance(tx, original.ownerId), replayed: false };
    });
  } catch (err) {
    translateLedgerError(err);
  }
}
