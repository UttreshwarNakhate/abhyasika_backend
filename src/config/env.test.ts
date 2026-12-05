import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseEnv } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://user:pw@localhost:5432/abhyasika',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
  OTP_HASH_SECRET: 'y'.repeat(32),
};

describe('parseEnv', () => {
  it('applies defaults', () => {
    const env = parseEnv({ ...base });
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4000,
      LOG_LEVEL: 'info',
      DB_POOL_MAX: 5,
      CORS_ORIGINS: [],
      TRUST_PROXY_HOPS: 0,
      API_DOCS_ENABLED: true,
    });
  });

  it('defaults API docs off and keeps info logging in production', () => {
    // Production-readiness rules (real OTP provider) are tested in auth.unit.test.ts.
    const env = parseEnv({ ...base, NODE_ENV: 'production' }, { enforceProductionRules: false });
    expect(env.API_DOCS_ENABLED).toBe(false);
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('is silent by default in tests', () => {
    expect(parseEnv({ ...base, NODE_ENV: 'test' }).LOG_LEVEL).toBe('silent');
  });

  it('parses comma-separated CORS origins, ignoring blanks and whitespace', () => {
    const env = parseEnv({ ...base, CORS_ORIGINS: ' https://owner.example.com, ,https://admin.example.com ' });
    expect(env.CORS_ORIGINS).toEqual(['https://owner.example.com', 'https://admin.example.com']);
  });

  it('parses boolean strings strictly', () => {
    expect(parseEnv({ ...base, NODE_ENV: 'production', API_DOCS_ENABLED: 'true' }, { enforceProductionRules: false }).API_DOCS_ENABLED).toBe(true);
    expect(() => parseEnv({ ...base, API_DOCS_ENABLED: 'maybe' })).toThrow(EnvValidationError);
  });

  it('rejects a non-postgres DATABASE_URL without echoing the value', () => {
    const secretUrl = 'mysql://admin:SuperSecret123@db.internal/x';
    let error: unknown;
    try {
      parseEnv({ DATABASE_URL: secretUrl });
    } catch (err) {
      error = err;
    }
    expect(error).toBeInstanceOf(EnvValidationError);
    expect((error as Error).message).toContain('DATABASE_URL');
    expect((error as Error).message).not.toContain('SuperSecret123');
  });

  it('reports every invalid variable at once', () => {
    expect(() => parseEnv({ PORT: '70000', CORS_ORIGINS: 'not-a-url', JWT_ACCESS_SECRET: 'short' })).toThrow(
      /DATABASE_URL[\s\S]*PORT|PORT[\s\S]*DATABASE_URL/,
    );
  });
});
