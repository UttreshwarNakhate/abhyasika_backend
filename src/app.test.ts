import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';

const healthyApp = () => createApp({ checkDatabase: () => Promise.resolve() });

describe('app', () => {
  it('GET /health/live responds without touching the database', async () => {
    const checkDatabase = vi.fn(() => Promise.resolve());
    const res = await request(createApp({ checkDatabase })).get('/health/live');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ok' } });
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it('GET /health/ready returns 503 SERVICE_UNAVAILABLE when the database is unreachable', async () => {
    const app = createApp({ checkDatabase: () => Promise.reject(new Error('ECONNREFUSED 10.0.0.5:5432')) });
    const res = await request(app).get('/health/ready');
    expect(res.status).toBe(503);
    expect(res.body.error).toMatchObject({ code: 'SERVICE_UNAVAILABLE', message: 'Database unreachable' });
    expect(JSON.stringify(res.body)).not.toContain('10.0.0.5');
  });

  it('sets security headers and hides the framework', async () => {
    const res = await request(healthyApp()).get('/health/live');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows configured CORS origins only', async () => {
    const allowed = await request(healthyApp()).get('/health/live').set('Origin', 'http://allowed.test');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://allowed.test');

    const denied = await request(healthyApp()).get('/health/live').set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rejects malformed JSON with INVALID_JSON', async () => {
    const res = await request(healthyApp())
      .post('/api/v1/anything')
      .set('Content-Type', 'application/json')
      .send('{"phone": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('rejects bodies over the size limit with PAYLOAD_TOO_LARGE', async () => {
    const res = await request(healthyApp())
      .post('/api/v1/anything')
      .send({ blob: 'x'.repeat(150 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('returns ROUTE_NOT_FOUND under /api/v1 for unmounted routes', async () => {
    const res = await request(healthyApp()).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('serves the OpenAPI document with registered paths', async () => {
    const res = await request(healthyApp()).get('/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/health/live', '/health/ready']));
    expect(res.body.components.schemas.ErrorResponse).toBeDefined();
  });

  it('serves Swagger UI', async () => {
    const res = await request(healthyApp()).get('/docs/').redirects(1);
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
  });
});
