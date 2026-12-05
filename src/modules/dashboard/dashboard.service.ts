import { prisma } from '../../db/prisma.js';
import { getSettings } from '../settings/settings.service.js';
import { loadAdminStats } from './dashboard.repository.js';

export async function getAdminDashboard() {
  const settings = await getSettings();
  const overdueBefore = new Date(Date.now() - settings.verificationSlaHours * 3_600_000);
  const s = await loadAdminStats(prisma, overdueBefore);

  return {
    users: s.usersByRole,
    owners: s.ownersByStatus,
    libraries: s.librariesByStatus,
    bookings: s.bookingsByStatus,
    payments: s.paymentsByStatus,
    /** Things an admin should act on. */
    attention: {
      ownersPendingReview: s.ownersByStatus.pending ?? 0,
      librariesPendingReview: s.librariesByStatus.pending ?? 0,
      overdueVerifications: s.overdueVerifications,
      /** Open exception cases, e.g. money received after the seat was re-assigned. */
      bookingsNeedingResolution: s.bookingsNeedingResolution,
      commissionNotConfigured: settings.commissionBp === null,
    },
    /** Confirmed bookings only. Owners hold the money in V1; commission is a receivable. */
    money: {
      grossPaise: s.money.gross,
      commissionAccruedPaise: s.money.commission,
      ownerNetPaise: s.money.owner_net,
      commissionSettledPaise: s.money.settled,
      commissionOutstandingPaise: s.money.commission - s.money.settled,
    },
  };
}
