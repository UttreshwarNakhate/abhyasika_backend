import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError } from './app-error.js';
import { getDriverAdapterCause, toAppError } from './translate-error.js';

function prismaKnownError(code: string, cause?: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError('internal detail: constraint "users_phone_key"', {
    code,
    clientVersion: 'test',
    ...(cause && { meta: { driverAdapterError: { name: 'DriverAdapterError', cause } } }),
  });
}

describe('driver adapter errors (shape observed from @prisma/adapter-pg 7.10)', () => {
  it.each(['DatabaseNotReachable', 'ConnectionClosed', 'SocketTimeout', 'TooManyConnections'])(
    'maps %s to SERVICE_UNAVAILABLE',
    (kind) => {
      const err = toAppError(prismaKnownError('P2010', { kind, host: '127.0.0.1', port: 5432 }));
      expect(err).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    },
  );

  it.each(['40001', '40P01'])('maps postgres SQLSTATE %s to CONCURRENT_UPDATE', (originalCode) => {
    const err = toAppError(prismaKnownError('P2010', { kind: 'postgres', code: originalCode, originalCode }));
    expect(err.code).toBe('CONCURRENT_UPDATE');
  });

  it('exposes the SQLSTATE for domain-specific mapping', () => {
    const err = prismaKnownError('P2010', { kind: 'postgres', originalCode: '23P01', originalMessage: 'conflicting key' });
    expect(getDriverAdapterCause(err)).toEqual({ kind: 'postgres', originalCode: '23P01' });
    expect(getDriverAdapterCause(new Error('x'))).toBeNull();
    expect(getDriverAdapterCause(prismaKnownError('P2002'))).toBeNull();
  });
});

describe('toAppError', () => {
  it('passes AppError through unchanged', () => {
    const original = new AppError('FORBIDDEN');
    expect(toAppError(original)).toBe(original);
  });

  it('maps ZodError to VALIDATION_FAILED with issue details', () => {
    const result = z.object({ phone: z.string() }).safeParse({});
    const err = toAppError(result.error);
    expect(err.code).toBe('VALIDATION_FAILED');
    expect(err.status).toBe(400);
    expect(err.details).toEqual([expect.objectContaining({ location: 'body', path: 'phone' })]);
  });

  it.each([
    ['entity.parse.failed', 400, 'INVALID_JSON'],
    ['entity.too.large', 413, 'PAYLOAD_TOO_LARGE'],
  ])('maps body-parser error %s', (type, status, code) => {
    const err = toAppError(Object.assign(new Error('raw parser message'), { type, status }));
    expect(err).toMatchObject({ code, status });
  });

  it.each([
    ['P2002', 'CONFLICT', 409],
    ['P2003', 'CONFLICT', 409],
    ['P2025', 'NOT_FOUND', 404],
    ['P2034', 'CONCURRENT_UPDATE', 409],
  ])('maps Prisma %s to %s without leaking the database message', (prismaCode, code, status) => {
    const err = toAppError(prismaKnownError(prismaCode));
    expect(err).toMatchObject({ code, status });
    expect(err.message).not.toContain('users_phone_key');
  });

  it('maps unknown Prisma codes and arbitrary errors to a generic INTERNAL_ERROR', () => {
    for (const input of [prismaKnownError('P9999'), new Error('select * from secrets'), 'a string', null]) {
      const err = toAppError(input);
      expect(err.code).toBe('INTERNAL_ERROR');
      expect(err.status).toBe(500);
      expect(err.message).toBe('Something went wrong');
    }
  });
});
