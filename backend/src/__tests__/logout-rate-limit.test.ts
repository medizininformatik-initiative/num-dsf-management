/**
 * logout-rate-limit.test.ts – logoutRateLimit is a per-IP bucket: the request
 * after RATE_LIMIT_LOGOUT_MAX gets 429 with the standard RATE_LIMITED error.
 * Dependencies: supertest, express, redis.service, rateLimit.middleware
 */
import express, { type Express } from 'express';
import request from 'supertest';
import { redis } from '../services/redis.service';
import { logoutRateLimit } from '../middleware/rateLimit.middleware';

const MAX = parseInt(process.env.RATE_LIMIT_LOGOUT_MAX || '30', 10);
const ips: string[] = [];

function buildApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.post('/logout', logoutRateLimit, (_req, res) =>
    res.json({ data: { message: 'Logged out' } }),
  );
  return app;
}

function freshIp(): string {
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  ips.push(ip);
  return ip;
}

afterAll(async () => {
  for (const ip of ips) await redis.del(`ratelimit:logout:${ip}`);
});

describe('logoutRateLimit', () => {
  it('allows MAX requests per IP, then answers 429 RATE_LIMITED', async () => {
    const app = buildApp();
    const ip = freshIp();
    for (let i = 0; i < MAX; i++) {
      const res = await request(app).post('/logout').set('X-Forwarded-For', ip);
      expect(res.status).toBe(200);
    }
    const blocked = await request(app).post('/logout').set('X-Forwarded-For', ip);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('counts each source IP separately', async () => {
    const app = buildApp();
    const res = await request(app).post('/logout').set('X-Forwarded-For', freshIp());
    expect(res.status).toBe(200);
  });
});
