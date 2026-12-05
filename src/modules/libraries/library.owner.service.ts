import { Prisma, type LibraryStatus } from '../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import { withTransaction, type DbClient } from '../../db/transaction.js';
import { assertTransition, concurrentTransition, type Transition } from '../../shared/domain/status-transition.js';
import { AppError } from '../../shared/errors/app-error.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { normalizeKey } from '../../shared/utils/format.js';
import { recordAudit } from '../audit/audit.service.js';
import { assertOwnerCanWrite, getOwnProfile } from '../owners/owner.service.js';
import {
  countSeatsByStatus,
  findLibraryDetail,
  insertLibrary,
  listOwnLibraries,
  loadReadinessFacts,
  lockOwnedLibrary,
  markLibrarySubmitted,
  updateLibrary,
  type OwnedLibraryLock,
} from './library.repository.js';
import { findReadinessProblems } from './library.rules.js';
import { toLibraryDetail } from './library.service.js';
import type { CreateLibraryBody, UpdateLibraryBody } from './library.vendor.schema.js';

/**
 * Owner-side library management. Every write locks the library row through
 * `lockForOwnerWrite`, which also enforces ownership (404 for anyone else's library), owner
 * suspension and library suspension.
 */

const notFound = () => new AppError('NOT_FOUND', { message: 'Library not found' });

export const LIBRARY_SUBMIT: Transition<LibraryStatus> = { from: ['draft', 'rejected'], to: 'pending' };

/**
 * [PCC] Fields that identify a library to students. Changing any of them on an approved library
 * sends it back to admin review (status → pending). Other fields change immediately.
 */
export const REAPPROVAL_FIELDS = ['name', 'address', 'city', 'area', 'pincode'] as const;

export async function lockForOwnerWrite(tx: DbClient, ctx: RequestContext, libraryId: string): Promise<OwnedLibraryLock> {
  const lock = await lockOwnedLibrary(tx, ctx.actor.userId, libraryId);
  if (lock === null) throw notFound();
  assertOwnerCanWrite(lock.ownerStatus);
  if (lock.status === 'suspended') throw new AppError('LIBRARY_SUSPENDED');
  return lock;
}

export async function listMyLibraries(ownerId: string) {
  await getOwnProfile(ownerId);
  return listOwnLibraries(prisma, ownerId);
}

/** Full detail for the owner, plus what still blocks submission/approval. */
export async function getMyLibrary(ownerId: string, libraryId: string, db: DbClient = prisma) {
  const row = await findLibraryDetail(db, libraryId);
  if (row === null || row.ownerId !== ownerId) throw notFound();
  const [seatSummary, facts] = await Promise.all([countSeatsByStatus(db, libraryId), loadReadinessFacts(db, libraryId)]);
  return {
    ...toLibraryDetail(row),
    seatSummary,
    readinessProblems: facts === null ? [] : findReadinessProblems(facts),
  };
}

const toTime = (hhmm: string) => new Date(`1970-01-01T${hhmm}:00.000Z`);

/** API body → columns. Only keys present in the body are written; search keys follow city/area. */
function toLibraryColumns(body: UpdateLibraryBody): Prisma.LibraryUncheckedUpdateInput {
  const data: Prisma.LibraryUncheckedUpdateInput = {};
  if (body.name !== undefined) data.name = body.name;
  if (body.description !== undefined) data.description = body.description;
  if (body.address !== undefined) data.address = body.address;
  if (body.city !== undefined) {
    data.city = body.city;
    data.cityKey = normalizeKey(body.city);
  }
  if (body.area !== undefined) {
    data.area = body.area;
    data.areaKey = body.area === null ? null : normalizeKey(body.area);
  }
  if (body.pincode !== undefined) data.pincode = body.pincode;
  if (body.latitude !== undefined) data.latitude = body.latitude;
  if (body.longitude !== undefined) data.longitude = body.longitude;
  if (body.openingTime !== undefined) data.openingTime = body.openingTime === null ? null : toTime(body.openingTime);
  if (body.closingTime !== undefined) data.closingTime = body.closingTime === null ? null : toTime(body.closingTime);
  if (body.closedWeekdays !== undefined) data.closedWeekdays = [...body.closedWeekdays].sort((a, b) => a - b);
  if (body.facilities !== undefined) data.facilities = body.facilities;
  if (body.rules !== undefined) data.rules = body.rules;
  if (body.contactPhone !== undefined) data.contactPhone = body.contactPhone;
  return data;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

/** Creates the owner's library as a draft. V1: one library per owner (UNIQUE owner_id). */
export async function createMyLibrary(ctx: RequestContext, body: CreateLibraryBody) {
  const ownerId = ctx.actor.userId;
  let libraryId: string;
  try {
    libraryId = await withTransaction(async (tx) => {
      const profile = await getOwnProfile(ownerId, tx);
      assertOwnerCanWrite(profile.status);
      if (profile.library !== null) throw new AppError('LIBRARY_ALREADY_EXISTS', { details: { libraryId: profile.library.id } });

      const columns = toLibraryColumns(body) as Prisma.LibraryUncheckedCreateInput;
      const { id } = await insertLibrary(tx, { ...columns, ownerId, status: 'draft', createdBy: ownerId, updatedBy: ownerId });
      await recordAudit(tx, ctx, { action: 'library.created', entityType: 'library', entityId: id, after: body });
      return id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('LIBRARY_ALREADY_EXISTS', { cause: err }); // concurrent create
    throw err;
  }
  return getMyLibrary(ownerId, libraryId);
}

/**
 * Updates library details. On an approved library, a change to any REAPPROVAL_FIELDS moves it
 * back to `pending` (hidden from search until an admin approves again; existing bookings stay).
 */
export async function updateMyLibrary(ctx: RequestContext, libraryId: string, body: UpdateLibraryBody) {
  const ownerId = ctx.actor.userId;

  await withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    const current = await findLibraryDetail(tx, libraryId);
    if (current === null) throw notFound();
    const currentApi = toLibraryDetail(current) as Record<string, unknown>;

    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(body)) {
      const normalised = key === 'closedWeekdays' && Array.isArray(value) ? [...(value as number[])].sort((a, b) => a - b) : value;
      if (JSON.stringify(currentApi[key]) !== JSON.stringify(normalised)) {
        before[key] = currentApi[key];
        after[key] = normalised;
      }
    }
    if (Object.keys(after).length === 0) return;

    const data = toLibraryColumns(body);
    const needsReapproval = lock.status === 'approved' && REAPPROVAL_FIELDS.some((f) => f in after);
    if (needsReapproval) {
      data.status = 'pending';
      data.submittedAt = new Date();
    }
    await updateLibrary(tx, libraryId, { ...data, updatedBy: ownerId });

    await recordAudit(tx, ctx, {
      action: 'library.updated',
      entityType: 'library',
      entityId: libraryId,
      before: needsReapproval ? { ...before, status: 'approved' } : before,
      after: needsReapproval ? { ...after, status: 'pending' } : after,
      reason: needsReapproval ? `Re-approval required: changed ${REAPPROVAL_FIELDS.filter((f) => f in after).join(', ')}` : null,
    });
  });

  return getMyLibrary(ownerId, libraryId);
}

/** draft | rejected → pending. Requires an approved owner and a library that passes readiness. */
export async function submitMyLibrary(ctx: RequestContext, libraryId: string) {
  const ownerId = ctx.actor.userId;

  await withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    assertTransition(lock.status, LIBRARY_SUBMIT, 'submit library');
    if (lock.ownerStatus !== 'approved') throw new AppError('OWNER_NOT_APPROVED', { details: { ownerStatus: lock.ownerStatus } });

    const facts = await loadReadinessFacts(tx, libraryId);
    const problems = facts === null ? [] : findReadinessProblems(facts);
    if (problems.length > 0) throw new AppError('LIBRARY_INCOMPLETE', { details: problems });

    if (!(await markLibrarySubmitted(tx, libraryId, LIBRARY_SUBMIT.from, ownerId))) throw concurrentTransition('submit library');
    await recordAudit(tx, ctx, {
      action: 'library.submitted',
      entityType: 'library',
      entityId: libraryId,
      before: { status: lock.status },
      after: { status: 'pending' },
    });
  });

  return getMyLibrary(ownerId, libraryId);
}

/** Owner pause/resume of new bookings, independent of admin approval. Idempotent. */
export async function setAcceptingBookings(ctx: RequestContext, libraryId: string, accepting: boolean) {
  const ownerId = ctx.actor.userId;

  await withTransaction(async (tx) => {
    const lock = await lockForOwnerWrite(tx, ctx, libraryId);
    if (lock.isAcceptingBookings === accepting) return;
    await updateLibrary(tx, libraryId, { isAcceptingBookings: accepting, updatedBy: ownerId });
    await recordAudit(tx, ctx, {
      action: accepting ? 'library.resumed' : 'library.paused',
      entityType: 'library',
      entityId: libraryId,
      before: { isAcceptingBookings: !accepting },
      after: { isAcceptingBookings: accepting },
    });
  });

  return getMyLibrary(ownerId, libraryId);
}
