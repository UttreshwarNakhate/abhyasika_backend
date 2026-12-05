import { ERROR_CODES, type ErrorCode } from './error-codes.js';

export interface AppErrorOptions {
  /** Client-facing message. Defaults to the registry message for the code. */
  message?: string;
  /** Client-facing structured details (e.g. validation issues). Must never contain secrets. */
  details?: unknown;
  /** Underlying error, kept for logs only. */
  cause?: unknown;
  /** Sent as the Retry-After header (seconds). */
  retryAfterSeconds?: number;
}

/**
 * The only error type that is allowed to reach the client with its own message.
 * Anything else is reported as INTERNAL_ERROR.
 */
export class AppError extends Error {
  override readonly name = 'AppError';
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: unknown;
  readonly retryAfterSeconds: number | undefined;

  constructor(code: ErrorCode, options: AppErrorOptions = {}) {
    super(options.message ?? ERROR_CODES[code].message, { cause: options.cause });
    this.code = code;
    this.status = ERROR_CODES[code].status;
    this.details = options.details;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}
