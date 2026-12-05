import type { OwnerStatus } from '../../generated/prisma/client.js';
import { prisma } from '../../db/prisma.js';
import { withTransaction } from '../../db/transaction.js';
import { assertTransition, concurrentTransition, type Transition } from '../../shared/domain/status-transition.js';
import { AppError } from '../../shared/errors/app-error.js';
import { pageMeta } from '../../shared/http/pagination.js';
import type { RequestContext } from '../../shared/http/request-context.js';
import { recordAudit } from '../audit/audit.service.js';
import { createNotification } from '../notifications/notification.repository.js';
import { findOwner, listOwners as listOwnerRows, updateOwnerStatus } from './owner.repository.js';
import type { ListOwnersQuery } from './owner.schema.js';

export type OwnerAction = 'approve' | 'reject' | 'suspend' | 'reinstate';

export const OWNER_TRANSITIONS: Record<OwnerAction, Transition<OwnerStatus>> = {
  approve: { from: ['pending'], to: 'approved' },
  reject: { from: ['pending'], to: 'rejected' },
  suspend: { from: ['approved'], to: 'suspended' },
  reinstate: { from: ['suspended'], to: 'approved' },
};

const OWNER_MESSAGES: Record<OwnerAction, { title: string; body: (reason?: string) => string }> = {
  approve: { title: 'Owner account approved', body: () => 'Your owner account is approved. You can now submit your library for review.' },
  reject: { title: 'Owner account rejected', body: (r) => `Your owner registration was rejected: ${r ?? ''}` },
  suspend: { title: 'Owner account suspended', body: (r) => `Your owner account has been suspended: ${r ?? ''}` },
  reinstate: { title: 'Owner account reinstated', body: () => 'Your owner account has been reinstated.' },
};

export async function listOwners(query: ListOwnersQuery) {
  const { page, limit, ...filters } = query;
  const { items, total } = await listOwnerRows(prisma, filters, { page, limit });
  return { items, meta: pageMeta({ page, limit }, total) };
}

export async function getOwner(ownerId: string) {
  const owner = await findOwner(prisma, ownerId);
  if (owner === null) throw new AppError('NOT_FOUND', { message: 'Owner not found' });
  return owner;
}

/**
 * Applies an approval-workflow action. Reasons are mandatory for reject/suspend (enforced by the
 * route schema) and are stored on the profile (rejection) and in the audit log (all actions).
 */
export async function changeOwnerStatus(ctx: RequestContext, ownerId: string, action: OwnerAction, reason?: string) {
  const transition = OWNER_TRANSITIONS[action];

  await withTransaction(async (tx) => {
    const owner = await findOwner(tx, ownerId);
    if (owner === null) throw new AppError('NOT_FOUND', { message: 'Owner not found' });
    assertTransition(owner.status, transition, `${action} owner`);

    const updated = await updateOwnerStatus(tx, ownerId, transition.from, {
      status: transition.to,
      rejectionReason: action === 'reject' ? (reason ?? null) : null,
      reviewedById: ctx.actor.userId,
    });
    if (!updated) throw concurrentTransition(`${action} owner`);

    await recordAudit(tx, ctx, {
      action: `owner.${action}`,
      entityType: 'owner',
      entityId: ownerId,
      before: { status: owner.status },
      after: { status: transition.to },
      reason: reason ?? null,
    });
    await createNotification(tx, {
      userId: ownerId,
      type: `owner_${action}`,
      title: OWNER_MESSAGES[action].title,
      body: OWNER_MESSAGES[action].body(reason),
      createdBy: ctx.actor.userId,
    });
  });

  return getOwner(ownerId);
}
