import type { Prisma } from '../../generated/prisma/client.js';
import type { DbClient } from '../../db/transaction.js';
import { toSkipTake, type PaginationQuery } from '../../shared/http/pagination.js';

const paymentSelect = {
  id: true,
  bookingId: true,
  libraryId: true,
  method: true,
  amountPaise: true,
  claimedAmountPaise: true,
  receivedAmountPaise: true,
  status: true,
  payerReference: true,
  proofPath: true,
  submittedAt: true,
  verifiedById: true,
  verifiedAt: true,
  rejectionReason: true,
  createdAt: true,
  updatedAt: true,
  booking: {
    select: {
      bookingRef: true,
      status: true,
      studentId: true,
      resolutionRequiredAt: true,
      resolvedAt: true,
      student: { select: { name: true, phone: true } },
    },
  },
  library: { select: { name: true } },
} satisfies Prisma.PaymentSelect;

export interface PaymentFilters {
  status?: Prisma.PaymentWhereInput['status'];
  method?: 'online_qr' | 'on_site' | undefined;
  libraryId?: string | undefined;
  bookingId?: string | undefined;
  reference?: string | undefined;
  submittedBefore?: Date | undefined;
}

export async function listPayments(db: DbClient, f: PaymentFilters, page: PaginationQuery) {
  const where: Prisma.PaymentWhereInput = {
    ...(f.status !== undefined && { status: f.status }),
    ...(f.method !== undefined && { method: f.method }),
    ...(f.libraryId !== undefined && { libraryId: f.libraryId }),
    ...(f.bookingId !== undefined && { bookingId: f.bookingId }),
    ...(f.reference !== undefined && { payerReference: f.reference }),
    ...(f.submittedBefore !== undefined && { submittedAt: { lt: f.submittedBefore } }),
  };
  const [items, total] = await Promise.all([
    db.payment.findMany({ where, select: paymentSelect, orderBy: { createdAt: 'desc' }, ...toSkipTake(page) }),
    db.payment.count({ where }),
  ]);
  return { items, total };
}

export async function findPayment(db: DbClient, paymentId: string) {
  return db.payment.findUnique({ where: { id: paymentId }, select: paymentSelect });
}
