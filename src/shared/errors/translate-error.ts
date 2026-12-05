import { ZodError } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError } from './app-error.js';

export interface ValidationIssue {
  location: 'body' | 'query' | 'params';
  path: string;
  message: string;
}

export function zodIssuesToDetails(error: ZodError, location: ValidationIssue['location']): ValidationIssue[] {
  return error.issues.map((issue) => ({ location, path: issue.path.join('.'), message: issue.message }));
}

/** Errors raised by Express' body parser (http-errors with a `type`). */
function isBodyParserError(err: unknown): err is { type: string; status: number } {
  return typeof err === 'object' && err !== null && 'type' in err && 'status' in err && typeof err.type === 'string';
}

/**
 * With the pg driver adapter, database failures (including raw-SQL ones, Prisma code P2010) carry
 * a structured cause in `meta.driverAdapterError.cause`: `kind` plus, for kind "postgres", the
 * SQLSTATE in `originalCode` (e.g. 23P01 exclusion violation, 40P01 deadlock).
 */
export interface DriverAdapterCause {
  kind: string;
  originalCode?: string;
}

export function getDriverAdapterCause(err: unknown): DriverAdapterCause | null {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return null;
  const cause = (err.meta as { driverAdapterError?: { cause?: unknown } } | undefined)?.driverAdapterError?.cause;
  if (typeof cause !== 'object' || cause === null || !('kind' in cause) || typeof cause.kind !== 'string') return null;
  const originalCode = 'originalCode' in cause && typeof cause.originalCode === 'string' ? cause.originalCode : undefined;
  return originalCode === undefined ? { kind: cause.kind } : { kind: cause.kind, originalCode };
}

const UNAVAILABLE_KINDS = new Set([
  'DatabaseNotReachable',
  'DatabaseDoesNotExist',
  'DatabaseAccessDenied',
  'AuthenticationFailed',
  'ConnectionClosed',
  'SocketTimeout',
  'TlsConnectionError',
  'TooManyConnections',
]);

function translatePrismaError(err: unknown): AppError | null {
  const cause = getDriverAdapterCause(err);
  if (cause !== null) {
    if (UNAVAILABLE_KINDS.has(cause.kind)) return new AppError('SERVICE_UNAVAILABLE', { cause: err });
    if (cause.kind === 'TransactionWriteConflict') return new AppError('CONCURRENT_UPDATE', { cause: err });
    if (cause.kind === 'postgres' && (cause.originalCode === '40001' || cause.originalCode === '40P01')) {
      return new AppError('CONCURRENT_UPDATE', { cause: err }); // serialization failure / deadlock
    }
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002': // unique constraint
      case 'P2003': // foreign key constraint
        return new AppError('CONFLICT', { cause: err });
      case 'P2025': // required record not found
        return new AppError('NOT_FOUND', { cause: err });
      case 'P2034': // write conflict / deadlock
        return new AppError('CONCURRENT_UPDATE', { cause: err });
      default:
        return null;
    }
  }
  if (err instanceof Prisma.PrismaClientInitializationError) {
    return new AppError('SERVICE_UNAVAILABLE', { cause: err });
  }
  return null;
}

/**
 * Converts any thrown value into an AppError. Unknown errors become INTERNAL_ERROR with a
 * generic message: internal details (SQL, stack, constraint names) never reach the client.
 */
export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;

  if (err instanceof ZodError) {
    return new AppError('VALIDATION_FAILED', { details: zodIssuesToDetails(err, 'body'), cause: err });
  }

  if (isBodyParserError(err)) {
    if (err.type === 'entity.parse.failed') return new AppError('INVALID_JSON', { cause: err });
    if (err.type === 'entity.too.large') return new AppError('PAYLOAD_TOO_LARGE', { cause: err });
    if (err.status === 415) return new AppError('UNSUPPORTED_MEDIA_TYPE', { cause: err });
  }

  return translatePrismaError(err) ?? new AppError('INTERNAL_ERROR', { cause: err });
}
