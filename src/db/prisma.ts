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

const UTC_ZONES = new Set(['UTC', 'Etc/UTC', 'UCT', 'Etc/UCT', 'Universal', 'Etc/Universal', 'Zulu', 'Etc/Zulu', 'GMT', 'Etc/GMT']);

/**
 * The pg driver adapter exchanges timestamptz values as offset-less UTC text, so the session
 * TimeZone must be UTC or every stored instant is shifted (see migration
 * 20261206000000_database_timezone_utc). Returns the session time zone; throws if it is not UTC.
 */
export async function assertUtcSession(): Promise<string> {
  const rows = await prisma.$queryRaw<{ tz: string }[]>`SELECT current_setting('TimeZone') AS tz`;
  const tz = rows[0]?.tz ?? 'unknown';
  if (!UTC_ZONES.has(tz)) {
    throw new Error(
      `PostgreSQL session TimeZone is "${tz}", expected UTC. Run the migrations (prisma migrate deploy) or ALTER DATABASE <name> SET timezone TO 'UTC', then reconnect.`,
    );
  }
  return tz;
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
