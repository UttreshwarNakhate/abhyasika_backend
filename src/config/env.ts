import { existsSync } from 'node:fs';
import { z } from 'zod';

const postgresUrl = z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// or postgresql:// URL' });

const commaSeparatedOrigins = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  )
  .pipe(z.array(z.url({ protocol: /^https?$/, error: 'each origin must be an http(s) URL' })));

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),

    DATABASE_URL: postgresUrl,
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).default(5),
    DB_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(15_000),

    CORS_ORIGINS: commaSeparatedOrigins,
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).default(60_000),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),

    // HS256 key for access tokens. 32+ chars of randomness (e.g. `openssl rand -base64 48`).
    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    JWT_ISSUER: z.string().min(1).default('abhyasika-api'),
    JWT_AUDIENCE: z.string().min(1).default('abhyasika-clients'),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3_600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    // OTP login. `console` prints codes to the log and is refused in production.
    OTP_PROVIDER: z.enum(['console']).default('console'),
    // HMAC key for OTP hashes: a leaked otp_codes table cannot be brute-forced offline without it.
    OTP_HASH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
    OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(30),
    OTP_MAX_PER_PHONE_PER_HOUR: z.coerce.number().int().min(1).max(20).default(5),
    OTP_MAX_PER_IP_PER_HOUR: z.coerce.number().int().min(1).max(500).default(30),

    API_DOCS_ENABLED: z.stringbool().optional(),
    SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(10_000),
  })
  .transform((raw) => ({
    ...raw,
    LOG_LEVEL: raw.LOG_LEVEL ?? (raw.NODE_ENV === 'test' ? 'silent' : 'info'),
    API_DOCS_ENABLED: raw.API_DOCS_ENABLED ?? raw.NODE_ENV !== 'production',
  }));

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  override readonly name = 'EnvValidationError';
}

/**
 * Validates configuration. Error messages name the variable and the rule, never the value,
 * so secrets cannot leak into logs.
 *
 * Production-readiness rules (e.g. a real OTP provider) are enforced by default; tests of
 * unrelated production defaults may opt out explicitly.
 */
export function parseEnv(source: NodeJS.ProcessEnv, { enforceProductionRules = true }: { enforceProductionRules?: boolean } = {}): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new EnvValidationError(`Invalid environment configuration:\n${problems}`);
  }
  if (enforceProductionRules && result.data.NODE_ENV === 'production' && result.data.OTP_PROVIDER === 'console') {
    throw new EnvValidationError(
      "Invalid environment configuration:\n  - OTP_PROVIDER: 'console' prints OTPs to logs and is not allowed in production",
    );
  }
  return result.data;
}

function loadEnvFile(): void {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  if (nodeEnv === 'production') return;
  const file = nodeEnv === 'test' ? '.env.test' : '.env';
  // Never overrides variables that are already set in the real environment.
  if (existsSync(file)) process.loadEnvFile(file);
}

loadEnvFile();

export const env: Readonly<Env> = Object.freeze(parseEnv(process.env));
