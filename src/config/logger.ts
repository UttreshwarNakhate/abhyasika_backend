import { pino, type LoggerOptions } from 'pino';
import { env } from './env.js';

/**
 * Paths that must never reach log output. Request bodies are never logged at all;
 * these cover headers and any object that is logged explicitly.
 */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.authorization',
  '*.password',
  '*.otp',
  '*.otpCode',
  '*.accessToken',
  '*.refreshToken',
  '*.token',
  '*.secret',
];

const options: LoggerOptions = {
  level: env.LOG_LEVEL,
  base: { service: 'abhyasika-api', env: env.NODE_ENV },
  redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
  timestamp: pino.stdTimeFunctions.isoTime,
};

if (env.NODE_ENV === 'development') {
  // pino-pretty is a dev dependency; production logs stay as JSON for Render's log stream.
  options.transport = { target: 'pino-pretty', options: { singleLine: true, translateTime: 'SYS:HH:MM:ss.l' } };
}

export const logger = pino(options);
