import type { LibraryStatus } from '../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import { withTransaction, type DbClient } from '../../db/transaction.js';
import { assertTransition, concurrentTransition, type Transition } from '../../shared/domain/status-transition.js';
import { AppError } from '../../shared/errors/app-error.js';
import { pageMeta } from '../../shared/http/pagination.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { toTimeOfDay } from '../../shared/utils/format.js';
import { recordAudit } from '../audit/audit.service.js';
import { createNotification } from '../notifications/notification.repository.js';
import {
  countSeatsByStatus,
  findLibraryDetail,
  listLibraries as listLibraryRows,
  loadReadinessFacts,
  updateLibraryStatus,
  type LibraryDetailRow,
} from './library.repository.js';
import { findReadinessProblems } from './library.rules.js';
import type { ListLibrariesQuery } from './library.schema.js';

export type LibraryAction = 'approve' | 'reject' | 'suspend' | 'reinstate';

export const LIBRARY_TRANSITIONS: Record<LibraryAction, Transition<LibraryStatus>> = {
  approve: { from: ['pending'], to: 'approved' },
  reject: { from: ['pending'], to: 'rejected' },
  suspend: { from: ['approved'], to: 'suspended' },
  reinstate: { from: ['suspended'], to: 'approved' },
};

const LIBRARY_MESSAGES: Record<LibraryAction, { title: string; body: (name: string, reason?: string) => string }> = {
  approve: { title: 'Library approved', body: (n) => `${n} is approved and now visible to students.` },
  reject: { title: 'Library rejected', body: (n, r) => `${n} was not approved: ${r ?? ''}` },
  suspend: { title: 'Library suspended', body: (n, r) => `${n} has been suspended: ${r ?? ''}` },
  reinstate: { title: 'Library reinstated', body: (n) => `${n} has been reinstated.` },
};

/** API shape of a library: decimals as numbers, times as HH:MM, prices with the on-site total. */
export function toLibraryDetail(row: LibraryDetailRow) {
  return {
    ...row,
    // Breakdown per plan: online (vendor QR) = standard price; on-site = standard + extra charge.
    prices: row.prices.map((p) => ({ ...p, onSitePricePaise: p.pricePaise + p.onSiteExtraPaise })),
    latitude: row.latitude === null ? null : Number(row.latitude),
    longitude: row.longitude === null ? null : Number(row.longitude),
    openingTime: toTimeOfDay(row.openingTime),
    closingTime: toTimeOfDay(row.closingTime),
  };
}

export async function listLibraries(query: ListLibrariesQuery) {
  const { page, limit, ...filters } = query;
  const { items, total } = await listLibraryRows(prisma, filters, { page, limit });
  const mapped = items.map(({ _count, ...rest }) => ({ ...rest, seatCount: _count.seats }));
  return { items: mapped, meta: pageMeta({ page, limit }, total) };
}

export async function getLibrary(libraryId: string) {
  const [row, seats] = await Promise.all([findLibraryDetail(prisma, libraryId), countSeatsByStatus(prisma, libraryId)]);
  if (row === null) throw new AppError('NOT_FOUND', { message: 'Library not found' });
  return { ...toLibraryDetail(row), seatSummary: seats };
}

/** Approving or reinstating requires an approved owner and a library that is ready to take bookings. */
async function assertReadyToGoLive(tx: DbClient, libraryId: string) {
  const facts = await loadReadinessFacts(tx, libraryId);
  if (facts === null) throw new AppError('NOT_FOUND', { message: 'Library not found' });
  if (facts.ownerStatus !== 'approved') {
    throw new AppError('OWNER_NOT_APPROVED', { details: { ownerStatus: facts.ownerStatus } });
  }
  const problems = findReadinessProblems(facts);
  if (problems.length > 0) throw new AppError('LIBRARY_INCOMPLETE', { details: problems });
}

export async function changeLibraryStatus(ctx: RequestContext, libraryId: string, action: LibraryAction, reason?: string) {
  const transition = LIBRARY_TRANSITIONS[action];

  await withTransaction(async (tx) => {
    const library = await findLibraryDetail(tx, libraryId);
    if (library === null) throw new AppError('NOT_FOUND', { message: 'Library not found' });
    assertTransition(library.status, transition, `${action} library`);

    if (transition.to === 'approved') await assertReadyToGoLive(tx, libraryId);

    const updated = await updateLibraryStatus(tx, libraryId, transition.from, {
      status: transition.to,
      rejectionReason: action === 'reject' ? (reason ?? null) : null,
      reviewedById: ctx.actor.userId,
    });
    if (!updated) throw concurrentTransition(`${action} library`);

    await recordAudit(tx, ctx, {
      action: `library.${action}`,
      entityType: 'library',
      entityId: libraryId,
      before: { status: library.status },
      after: { status: transition.to },
      reason: reason ?? null,
    });
    await createNotification(tx, {
      userId: library.ownerId,
      type: `library_${action}`,
      title: LIBRARY_MESSAGES[action].title,
      body: LIBRARY_MESSAGES[action].body(library.name, reason),
      data: { libraryId },
      createdBy: ctx.actor.userId,
    });
  });

  return getLibrary(libraryId);
}
