import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';

export interface NotificationInsert {
  userId: string;
  type: string;
  title: string;
  body: string;
  data?: Prisma.InputJsonValue;
  bookingId?: string | null;
  createdBy: string | null;
}

/**
 * Writes an in-app notification that doubles as a push outbox row. Insert it in the same
 * transaction as the event; the push worker (Phase 8) delivers rows with push_status=pending.
 */
export async function createNotification(db: DbClient, n: NotificationInsert): Promise<void> {
  await db.notification.create({
    data: {
      userId: n.userId,
      type: n.type,
      title: n.title,
      body: n.body,
      ...(n.data !== undefined && { data: n.data }),
      bookingId: n.bookingId ?? null,
      pushStatus: 'pending',
      nextPushAt: new Date(),
      createdBy: n.createdBy,
      updatedBy: n.createdBy,
    },
  });
}
