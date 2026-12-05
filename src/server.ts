import type { Server } from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { assertUtcSession, disconnectDatabase } from './db/prisma.js';
import { JOBS } from './jobs/index.js';
import { startScheduler } from './jobs/scheduler.js';

const app = createApp();

const server: Server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, docs: env.API_DOCS_ENABLED }, 'Abhyasika API listening');
  verifyDatabaseTimeZone();
});

/**
 * Wrong session time zone silently corrupts every timestamp (holds, OTPs, audit), so it is fatal.
 * An unreachable database is not: readiness reports it and the check simply did not run.
 */
function verifyDatabaseTimeZone(): void {
  assertUtcSession().then(
    (tz) => logger.info({ tz }, 'Database session time zone verified'),
    (err: unknown) => {
      if (err instanceof Error && err.message.includes('TimeZone')) {
        logger.fatal({ err }, 'Database session time zone is not UTC');
        void shutdown('database-timezone', 1);
      } else {
        logger.warn({ err }, 'Could not verify the database time zone (database unreachable?)');
      }
    },
  );
}

// Render's proxy keeps connections alive for up to 60s; our keep-alive must outlast it so the
// proxy never reuses a socket we already closed (which surfaces as random 502s).
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

const stopScheduler = startScheduler(JOBS);

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down: draining HTTP connections');
  stopScheduler();

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, env.SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  try {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
      server.closeIdleConnections();
    });
    await disconnectDatabase();
    logger.info('Shutdown complete');
    process.exit(exitCode);
  } catch (err) {
    logger.error({ err }, 'Error during shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection');
  void shutdown('unhandledRejection', 1);
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  void shutdown('uncaughtException', 1);
});
