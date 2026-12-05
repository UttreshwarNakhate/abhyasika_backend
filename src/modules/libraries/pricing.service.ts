import { prisma } from '../../db/prisma.js';
import { withTransaction } from '../../db/transaction.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { toPaise } from '../../shared/money.js';
import { recordAudit } from '../audit/audit.service.js';
import { lockForOwnerWrite } from './library.owner.service.js';
import { findOwnedLibrary, findPrice, listPrices, loadReadinessFacts, replacePriceRows, type PriceRowInput } from './library.repository.js';
import { findReadinessProblems } from './library.rules.js';
import type { PricePreviewQuery, ReplacePricesBody } from './library.vendor.schema.js';
import { quotePrice } from './pricing.rules.js';

/**
 * Vendor-controlled pricing (prompt §4.2). Prices are configuration: changing them affects new
 * bookings only, because every booking freezes its own price snapshot. Changes are audited
 * with the full before/after matrix, which is the price history (G6).
 */

type StoredPrice = Awaited<ReturnType<typeof listPrices>>[number];

function toPriceDto(p: StoredPrice) {
  return {
    seatType: p.seatType,
    bookingType: p.bookingType,
    pricePaise: p.pricePaise,
    onSiteExtraPaise: p.onSiteExtraPaise,
    /** Convenience total for pay-at-library bookings (per day/month). */
    onSitePricePaise: p.pricePaise + p.onSiteExtraPaise,
    updatedAt: p.updatedAt,
  };
}

const sameMatrix = (a: readonly PriceRowInput[], b: readonly PriceRowInput[]) => {
  const key = (rows: readonly PriceRowInput[]) =>
    JSON.stringify(
      rows.map((r) => `${r.seatType}:${r.bookingType}:${r.pricePaise}:${r.onSiteExtraPaise}`).sort(),
    );
  return key(a) === key(b);
};

async function assertOwned(ownerId: string, libraryId: string) {
  const library = await findOwnedLibrary(prisma, ownerId, libraryId);
  if (library === null) throw new AppError('NOT_FOUND', { message: 'Library not found' });
  return library;
}

export async function getMyPrices(ownerId: string, libraryId: string) {
  await assertOwned(ownerId, libraryId);
  return (await listPrices(prisma, libraryId)).map(toPriceDto);
}

/**
 * Replaces the whole price matrix. A live (approved) library must keep a price for every seat
 * type that has active seats, otherwise students could not book them.
 */
export async function replaceMyPrices(ctx: RequestContext, libraryId: string, body: ReplacePricesBody) {
  const rows: PriceRowInput[] = body.prices.map((p) => ({
    seatType: p.seatType,
    bookingType: p.bookingType,
    pricePaise: toPaise(p.pricePaise),
    onSiteExtraPaise: toPaise(p.onSiteExtraPaise),
  }));

  return withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    const before = await listPrices(tx, libraryId);
    if (sameMatrix(before, rows)) return before.map(toPriceDto);

    if (lock.status === 'approved') {
      const facts = await loadReadinessFacts(tx, libraryId);
      if (facts !== null) {
        const missing = findReadinessProblems({ ...facts, prices: rows }).filter((p) => p.code === 'MISSING_PRICE');
        if (missing.length > 0) {
          throw new AppError('LIBRARY_INCOMPLETE', {
            message: 'A live library must keep a price for every seat type that has active seats',
            details: missing,
          });
        }
      }
    }

    await replacePriceRows(tx, libraryId, rows, ctx.actor.userId);
    const after = await listPrices(tx, libraryId);
    await recordAudit(tx, ctx, {
      action: 'library.prices_updated',
      entityType: 'library',
      entityId: libraryId,
      before: before.map(({ updatedAt: _u, ...p }) => p),
      after: after.map(({ updatedAt: _u, ...p }) => p),
    });
    return after.map(toPriceDto);
  });
}

/**
 * Server-side price breakdown, computed exactly as the booking engine will compute the
 * booking's frozen snapshot. Commission is not included: it is platform-internal and set at
 * booking time.
 */
export async function previewMyPrice(ownerId: string, libraryId: string, query: PricePreviewQuery) {
  const library = await assertOwned(ownerId, libraryId);
  const price = await findPrice(prisma, libraryId, query.seatType, query.bookingType);
  if (price === null) {
    throw new AppError('PRICE_NOT_CONFIGURED', { details: { seatType: query.seatType, bookingType: query.bookingType } });
  }
  return {
    seatType: query.seatType,
    bookingType: query.bookingType,
    ...quotePrice(price, query.paymentMode, query.quantity),
    /** False if the library does not currently accept this payment mode (students could not choose it). */
    paymentModeAccepted: query.paymentMode === 'online_qr' ? library.acceptsOnlineQr : library.acceptsOnSite,
  };
}
