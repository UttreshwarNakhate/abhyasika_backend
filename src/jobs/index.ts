import { prisma } from '../db/prisma.js';
import { purgeAuthData } from '../modules/auth/auth.repository.js';
import type { Job } from './scheduler.js';

const DAY_MS = 86_400_000;

export const JOBS: readonly Job[] = [
  {
    // OTP rows are only needed for rate limits (1 h window); ended sessions are kept 30 days for support.
    name: 'auth-cleanup',
    intervalMs: 60 * 60_000,
    run: () => purgeAuthData(prisma, new Date(Date.now() - DAY_MS), new Date(Date.now() - 30 * DAY_MS)),
  },
];
