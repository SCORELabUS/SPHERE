import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import yaml from 'js-yaml';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const redisPing = vi.fn();
const registry: Record<string, unknown> = { cacheService: { ping: redisPing } };
vi.mock('../../main/config/container', () => ({ default: { resolve: (name: string) => registry[name] } }));

const { default: HealthService } = await import('../../main/services/HealthService');
const { default: loadRoutes } = await import('../../main/routes/HealthRoutes');
const { apiRateLimiter } = await import('../../main/middlewares/RateLimitMiddleware');
const { ROUTE_PERMISSIONS } = await import('../../main/config/permissions');

const spec: any = yaml.load(fs.readFileSync(path.resolve(__dirname, '../../../docs/sphere-api-docs.yaml'), 'utf8'));
const READY = '/api/v1/healthcheck/ready';
const never = () => new Promise<never>(() => {});

describe('GET /healthcheck/ready', () => {
  const mongoPing = vi.fn();
  let state: number;
  let app: express.Application;

  beforeEach(() => {
    state = mongoose.ConnectionStates.connected;
    mongoPing.mockReset().mockResolvedValue({ ok: 1 });
    redisPing.mockReset().mockResolvedValue(undefined);
    vi.spyOn(mongoose.connection, 'readyState', 'get').mockImplementation(() => state);
    (mongoose.connection as any).db = { command: mongoPing };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    registry.healthService = new HealthService();
    app = express();
    loadRoutes(app);
  });

  afterEach(() => {
    delete (mongoose.connection as any).db;
    vi.restoreAllMocks();
  });

  it('answers 200 when MongoDB and Redis answer', async () => {
    const response = await request(app).get(READY);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ready' });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(mongoPing).toHaveBeenCalledWith({ ping: 1 });
  });

  it.each([
    ['MongoDB is disconnected', () => { state = mongoose.ConnectionStates.disconnected; }],
    ['MongoDB fails', () => mongoPing.mockRejectedValue(new Error('mongodb:27017 refused'))],
    ['Redis fails', () => redisPing.mockRejectedValue(new Error('redis:6379 refused'))],
    ['MongoDB does not answer', () => mongoPing.mockImplementation(never)],
    ['Redis does not answer', () => redisPing.mockImplementation(never)],
  ])('answers 503 without details when %s', async (_case, breakIt) => {
    breakIt();
    const response = await request(app).get(READY);
    expect(response.status).toBe(503);
    expect(response.text).toBe('{"status":"unavailable"}');
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('shares one check between callers and checks again after 5 seconds', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const service = new HealthService();
    expect(await Promise.all([service.isReady(), service.isReady(), service.isReady()])).toEqual([true, true, true]);
    expect(mongoPing).toHaveBeenCalledTimes(1);

    redisPing.mockRejectedValue(new Error('down'));
    now.mockReturnValue(1_004_999);
    expect(await service.isReady()).toBe(true);
    now.mockReturnValue(1_005_000);
    expect(await service.isReady()).toBe(false);
  });

  it('leaves the liveness check as it was, whatever the dependencies do', async () => {
    redisPing.mockRejectedValue(new Error('down'));
    const response = await request(app).get('/api/v1/healthcheck');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ message: 'Service is up and running!' });
    expect(redisPing).not.toHaveBeenCalled();
  });

  it('is public, documented and never waits for the rate limiter, which needs Redis', async () => {
    expect(ROUTE_PERMISSIONS.find(rule => rule.path === '/healthcheck/ready')).toMatchObject({ methods: ['GET'], isPublic: true });
    const { get } = spec.paths['/healthcheck/ready'];
    expect(get.security).toEqual([]);
    expect(Object.keys(get.responses)).toEqual(['200', '503']);

    const next = vi.fn();
    await apiRateLimiter({ path: READY, ip: '203.0.113.1' } as any, {} as any, next);
    expect(next).toHaveBeenCalledOnce();
  });
});
