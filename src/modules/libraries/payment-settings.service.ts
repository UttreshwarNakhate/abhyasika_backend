import { prisma } from '../../db/prisma.js';
import { withTransaction, type DbClient } from '../../db/transaction.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { recordAudit } from '../audit/audit.service.js';
import { createNotification } from '../notifications/notification.repository.js';
import { lockForOwnerWrite } from './library.owner.service.js';
import { findOwnedLibrary, updateLibrary } from './library.repository.js';
import type { PaymentSettingsBody } from './library.vendor.schema.js';

/**
 * Vendor business QR / payment settings (prompt §4.1A, §4.7). The QR is the vendor's own UPI
 * account: students pay the vendor directly and the platform never holds the money. Students
 * will see these details only inside a booking's payment instructions (Phase 6).
 *
 * Changing where students pay is security-sensitive (a hijacked account could redirect
 * payments), so every change is audited and the owner is notified.
 */

type Settings = Pick<PaymentSettingsBody, 'acceptsOnlineQr' | 'acceptsOnSite' | 'upiVpa' | 'upiPayeeName' | 'paymentQrPath'>;

function pick(source: Settings): Settings {
  return {
    acceptsOnlineQr: source.acceptsOnlineQr,
    acceptsOnSite: source.acceptsOnSite,
    upiVpa: source.upiVpa,
    upiPayeeName: source.upiPayeeName,
    paymentQrPath: source.paymentQrPath,
  };
}

async function loadOwned(db: DbClient, ownerId: string, libraryId: string) {
  const library = await findOwnedLibrary(db, ownerId, libraryId);
  if (library === null) throw new AppError('NOT_FOUND', { message: 'Library not found' });
  return library;
}

function toDto(library: Settings & { updatedAt?: Date }) {
  return {
    ...pick(library),
    /** True when students can pay online right now. */
    onlineQrConfigured: library.acceptsOnlineQr && (library.upiVpa !== null || library.paymentQrPath !== null),
  };
}

export async function getMyPaymentSettings(ownerId: string, libraryId: string) {
  return toDto(await loadOwned(prisma, ownerId, libraryId));
}

/** Applies a change computed from the current settings, under the library row lock. */
async function applyChange(ctx: RequestContext, libraryId: string, action: string, compute: (current: Settings) => Settings) {
  return withTransaction(async (tx) => {
    await lockForOwnerWrite(tx, ctx, libraryId);
    const current = pick(await loadOwned(tx, ctx.actor.userId, libraryId));
    const next = compute(current);
    if (JSON.stringify(current) === JSON.stringify(next)) return toDto(current);

    await updateLibrary(tx, libraryId, { ...next, updatedBy: ctx.actor.userId });
    await recordAudit(tx, ctx, { action, entityType: 'library', entityId: libraryId, before: current, after: next });
    await createNotification(tx, {
      userId: ctx.actor.userId,
      type: 'payment_settings_changed',
      title: 'Payment details changed',
      body: 'The payment details students use to pay your library were changed. If this was not you, contact support immediately.',
      data: { libraryId },
      createdBy: ctx.actor.userId,
    });
    return toDto(next);
  });
}

/** Registers / replaces the business QR (UPI ID and/or QR image path) and the accepted modes. */
export async function updateMyPaymentSettings(ctx: RequestContext, libraryId: string, body: PaymentSettingsBody) {
  // The QR image must live under this library's own storage folder, never another library's.
  if (body.paymentQrPath !== null && !body.paymentQrPath.startsWith(`libraries/${libraryId}/`)) {
    throw new AppError('VALIDATION_FAILED', {
      details: [{ location: 'body', path: 'paymentQrPath', message: `must be inside libraries/${libraryId}/` }],
    });
  }
  return applyChange(ctx, libraryId, 'library.payment_settings_updated', () => pick(body));
}

/** Turns online QR payments off and removes the stored UPI/QR details. On-site must stay enabled. */
export async function deactivateMyQr(ctx: RequestContext, libraryId: string) {
  return applyChange(ctx, libraryId, 'library.qr_deactivated', (current) => {
    if (!current.acceptsOnSite) {
      throw new AppError('PAYMENT_MODE_REQUIRED', { message: 'Enable on-site payments before deactivating the QR' });
    }
    return { acceptsOnlineQr: false, acceptsOnSite: true, upiVpa: null, upiPayeeName: null, paymentQrPath: null };
  });
}
