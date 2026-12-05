import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../errors/app-error.js';
import { errorHandler, notFoundHandler } from './error-handler.js';
import { createRateLimiter } from './rate-limit.js';
import { requestId } from './request-id.js';
import { validated } from './validate.js';

const Params = z.object({ id: z.uuid() });
const Query = z.object({ page: z.coerce.number().int().min(1).default(1) });
const Body = z.object({ name: z.string().trim().min(1) });

function buildApp() {
  const app = express();
  app.use(requestId);
  app.use(express.json());

  app.post(
    '/items/:id',
    ...validated({ params: Params, query: Query, body: Body }, (req, res) => {
      // Typed from the schemas: req.query.page is a number, req.body.name a trimmed string.
      const page: number = req.query.page;
      res.json({ params: req.params, query: { page }, body: req.body });
    }),
  );
  app.get('/boom', () => {
    throw new Error('connection to db-prod-01 failed: password authentication failed');
  });
  app.get('/async-boom', async () => {
    await Promise.resolve();
    throw new AppError('FORBIDDEN', { message: 'Not your library' });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

const ID = '3f2b8c1e-8a4d-4e7a-9c1f-2b3c4d5e6f70';

describe('validated', () => {
  it('replaces params, query and body with parsed values (coerced, trimmed, unknown keys stripped)', async () => {
    const res = await request(buildApp()).post(`/items/${ID}?page=2&extra=x`).send({ name: '  Desk A ', role: 'admin' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ params: { id: ID }, query: { page: 2 }, body: { name: 'Desk A' } });
  });

  it('applies query defaults', async () => {
    const res = await request(buildApp()).post(`/items/${ID}`).send({ name: 'x' });
    expect(res.body.query).toEqual({ page: 1 });
  });

  it('reports problems from every part in a single 400', async () => {
    const res = await request(buildApp()).post('/items/not-a-uuid?page=0').send({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const locations = (res.body.error.details as { location: string }[]).map((d) => d.location).sort();
    expect(locations).toEqual(['body', 'params', 'query']);
  });
});

describe('errorHandler', () => {
  it('hides internal error details behind a generic 500', async () => {
    const res = await request(buildApp()).get('/boom');
    expect(res.status).toBe(500);
    expect(res.body.error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong',
      requestId: res.headers['x-request-id'],
    });
    expect(JSON.stringify(res.body)).not.toContain('db-prod-01');
  });

  it('handles errors thrown from async handlers (Express 5)', async () => {
    const res = await request(buildApp()).get('/async-boom');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'Not your library' });
  });

  it('returns ROUTE_NOT_FOUND for unknown routes', async () => {
    const res = await request(buildApp()).get('/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });
});

describe('requestId', () => {
  it('generates an id when none is supplied', async () => {
    const res = await request(buildApp()).get('/nope');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('echoes a safe caller-supplied id and replaces an unsafe one', async () => {
    const ok = await request(buildApp()).get('/nope').set('X-Request-Id', 'client-abc-12345');
    expect(ok.headers['x-request-id']).toBe('client-abc-12345');
    expect(ok.body.error.requestId).toBe('client-abc-12345');

    const bad = await request(buildApp()).get('/nope').set('X-Request-Id', 'bad id <script>');
    expect(bad.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('createRateLimiter', () => {
  it('returns RATE_LIMITED in the error envelope with Retry-After', async () => {
    const app = express();
    app.use(requestId);
    app.use(createRateLimiter({ windowMs: 60_000, limit: 2 }));
    app.get('/ping', (_req, res) => {
      res.json({ ok: true });
    });
    app.use(errorHandler);

    const agent = request(app);
    expect((await agent.get('/ping')).status).toBe(200);
    expect((await agent.get('/ping')).status).toBe(200);
    const limited = await agent.get('/ping');
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });
});
