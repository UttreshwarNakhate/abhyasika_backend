import { PrismaPg } from '@prisma/adapter-pg';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { PrismaClient } from '../generated/prisma/client.js';

const adapter = new PrismaPg(
  {
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
    // Server-side guard: no statement (and therefore no transaction step) may run unbounded.
    ...(env.DB_STATEMENT_TIMEOUT_MS > 0 && { statement_timeout: env.DB_STATEMENT_TIMEOUT_MS }),
  },
  {
    onPoolError: (err) => logger.error({ err }, 'PostgreSQL pool error'),
  },
);

/** Single PrismaClient per process. Creating it does not open a connection. */
export const prisma = new PrismaClient({
  adapter,
  log: [{ emit: 'event', level: 'warn' }],
});

prisma.$on('warn', (event) => logger.warn({ prisma: event }, 'Prisma warning'));

export type Db = typeof prisma;

/** Lightweight connectivity probe for readiness checks. */
export async function pingDatabase(timeoutMs = 2_000): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Database ping timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
