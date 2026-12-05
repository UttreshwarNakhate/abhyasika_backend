import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import pg from 'pg';

/**
 * Recreates the integration-test database from scratch and applies every migration with
 * `prisma migrate deploy`, exactly as production does. Refuses to run against any database
 * whose name does not end in `_test`.
 */
export default async function setup(): Promise<void> {
  process.env.NODE_ENV = 'test';
  if (existsSync('.env.test')) process.loadEnvFile('.env.test');

  const directUrl = process.env.DIRECT_URL;
  if (directUrl === undefined || process.env.DATABASE_URL === undefined) {
    throw new Error('Integration tests need DATABASE_URL and DIRECT_URL (see .env.test.example).');
  }

  const target = new URL(directUrl);
  const dbName = decodeURIComponent(target.pathname.slice(1));
  if (!/^[a-z0-9_]+_test$/.test(dbName)) {
    throw new Error(`Refusing to reset database "${dbName}": integration test databases must end with "_test".`);
  }
  if (new URL(process.env.DATABASE_URL).pathname !== target.pathname) {
    throw new Error('DATABASE_URL and DIRECT_URL must point to the same test database.');
  }

  const maintenance = new URL(directUrl);
  maintenance.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: maintenance.toString() });
  await admin.connect();
  try {
    // Identifier is validated by the regex above, so quoting is sufficient.
    await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.query(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.end();
  }

  // Run the Prisma CLI through the current Node binary: no shell, identical on Windows and Linux.
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], {
    stdio: 'inherit',
    env: process.env,
  });
}
