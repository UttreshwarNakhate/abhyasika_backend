import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          environment: 'node',
          // Unit tests never connect to a database. A syntactically valid placeholder lets the
          // app and Prisma client be constructed (construction does not open connections).
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: 'postgresql://unit:unit@127.0.0.1:1/unit_tests_do_not_connect',
            CORS_ORIGINS: 'http://allowed.test',
            LOG_LEVEL: 'silent',
            JWT_ACCESS_SECRET: 'unit-test-secret-at-least-32-characters-long',
            OTP_HASH_SECRET: 'unit-test-otp-secret-at-least-32-characters',
          },
        },
      },
      {
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          env: { NODE_ENV: 'test' },
          globalSetup: ['tests/integration/global-setup.ts'],
          // Files share one database; run them one at a time.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
