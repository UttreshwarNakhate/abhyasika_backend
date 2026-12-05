import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma 7 does not load .env files itself. Real environment variables always win
// (process.loadEnvFile never overrides variables that are already set).
const envFile = process.env.NODE_ENV === 'test' ? '.env.test' : '.env';
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Commands that talk to the database need DIRECT_URL. There is deliberately no fallback to
// DATABASE_URL: on Supabase that is the transaction pooler, which must never run migrations.
const needsDatabase = process.argv.some((arg) => ['migrate', 'db', 'studio'].includes(arg));
if (needsDatabase && !process.env.DIRECT_URL) {
  throw new Error(
    `DIRECT_URL is not set (checked the environment and ${envFile}). ` +
      'Locally use the same value as DATABASE_URL; on Supabase use the direct or session-mode connection.',
  );
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // Migrations must use a direct/session connection, never the transaction pooler.
    // Optional so that `prisma generate` works without a database (CI install, build).
    url: process.env.DIRECT_URL,
  },
});
