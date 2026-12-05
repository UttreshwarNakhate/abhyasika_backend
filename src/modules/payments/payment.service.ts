import { prisma } from '../../db/prisma.js';
import { AppError } from '../../shared/errors/app-error.js';
import { pageMeta } from '../../shared/http/pagination.js';
import { getSettings } from '../settings/settings.service.js';
import { findPayment, listPayments as listPaymentRows, type PaymentFilters } from './payment.repository.js';
import type { ListPaymentsQuery } from './payment.schema.js';

export async function listPayments(query: ListPaymentsQuery) {
  const { page, limit, overdue, status, ...rest } = query;
  const filters: PaymentFilters = { ...rest, status };

  if (overdue === true) {
    const { verificationSlaHours } = await getSettings();
    // Overdue = still waiting for owner verification beyond the SLA.
    filters.status = 'awaiting_verification';
    filters.submittedBefore = new Date(Date.now() - verificationSlaHours * 3_600_000);
  }

  const { items, total } = await listPaymentRows(prisma, filters, { page, limit });
  return { items, meta: pageMeta({ page, limit }, total) };
}

export async function getPayment(paymentId: string) {
  const payment = await findPayment(prisma, paymentId);
  if (payment === null) throw new AppError('NOT_FOUND', { message: 'Payment not found' });
  return payment;
}
