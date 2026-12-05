import { logger } from '../config/logger.js';
import { prisma } from '../db/prisma.js';

export interface Job {
  name: string;
  intervalMs: number;
  run: () => Promise<unknown>;
}

/**
 * Minimal in-process scheduler for housekeeping jobs. Each run takes a transaction-scoped
 * advisory lock, so with several instances only one executes a given job at a time.
 * Jobs must be idempotent and never required for correctness: a missed run is harmless.
 */
export function startScheduler(jobs: readonly Job[]): () => void {
  const timers = jobs.map((job) => {
    const tick = async () => {
      try {
        const result = await prisma.$transaction(async (tx) => {
          const [{ locked }] = await tx.$queryRaw<[{ locked: boolean }]>`
            SELECT pg_try_advisory_xact_lock(hashtextextended(${`job:${job.name}`}, 0)) AS locked`;
          return locked ? { ran: true as const, output: await job.run() } : { ran: false as const };
        });
        if (result.ran) logger.info({ job: job.name, result: result.output }, 'Job completed');
      } catch (err) {
        logger.error({ err, job: job.name }, 'Job failed');
      }
    };
    const timer = setInterval(() => void tick(), job.intervalMs);
    timer.unref();
    return timer;
  });

  return () => {
    for (const t of timers) clearInterval(t);
  };
}
