/**
 * rate-limit-audit.test.ts – A throttled key writes one RATE_LIMITED audit row
 * per window; every rejected request gets the same 429. The row names a user
 * only when the request is authenticated.
 * Dependencies: supertest, express, express-rate-limit, rateLimitAudit,
 *               audit.service (mocked)
 */
jest.mock('../services/audit.service', () => ({ writeAuditLog: jest.fn() }));

import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import request from 'supertest';
import { auditedLimitHandler } from '../middleware/rateLimitAudit';
import { writeAuditLog } from '../services/audit.service';

const writeMock = writeAuditLog as jest.MockedFunction<typeof writeAuditLog>;
const MAX = 3;
const WINDOW_MS = 1000;
const message = { error: { code: 'RATE_LIMITED', message: 'Too many requests.' } };

function buildApp(skipSuccessfulRequests = false): Express {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const email = req.get('x-user');
    if (email) (req as unknown as { user: { email: string } }).user = { email };
    next();
  });
  const limiter = rateLimit({
    windowMs: WINDOW_MS,
    max: MAX,
    skipSuccessfulRequests,
    keyGenerator: (req) => req.get('x-key') || 'none',
    handler: auditedLimitHandler('test'),
    message,
  });
  app.post('/probe', limiter, (_req, res) => {
    res.status(skipSuccessfulRequests ? 401 : 200).json({});
  });
  return app;
}

async function hit(app: Express, key: string, times: number, user?: string): Promise<void> {
  for (let i = 0; i < times; i++) {
    const req = request(app).post('/probe').set('x-key', key);
    if (user) req.set('x-user', user);
    const res = await req.send({ email: 'someone@example.de' });
    if (res.status === 429) expect(res.body).toEqual(message);
  }
}

beforeEach(() => {
  writeMock.mockReset();
  writeMock.mockResolvedValue(undefined);
});

describe('auditedLimitHandler', () => {
  it.each([false, true])(
    'writes one row for five requests over the limit (skipSuccessfulRequests %s)',
    async (skip) => {
      const app = buildApp(skip);
      await hit(app, 'a', MAX);
      expect(writeMock).not.toHaveBeenCalled();
      await hit(app, 'a', 5);
      expect(writeMock).toHaveBeenCalledTimes(1);
    },
  );

  it('writes a new row for another key and in the next window', async () => {
    const app = buildApp();
    await hit(app, 'a', MAX + 2);
    await hit(app, 'b', MAX + 2);
    expect(writeMock).toHaveBeenCalledTimes(2);

    await new Promise((resolve) => setTimeout(resolve, WINDOW_MS + 100));
    await hit(app, 'a', MAX + 2);
    expect(writeMock).toHaveBeenCalledTimes(3);
  });

  it('does not record the e-mail of the request body', async () => {
    await hit(buildApp(), 'a', MAX + 1);
    expect(writeMock.mock.calls[0][0]).toMatchObject({
      operation: 'RATE_LIMITED',
      userEmail: undefined,
      diffJson: { bucket: 'test', path: '/probe' },
    });
  });

  it('records the authenticated user', async () => {
    await hit(buildApp(), 'a', MAX + 1, 'admin@example.de');
    expect(writeMock.mock.calls[0][0]).toMatchObject({ userEmail: 'admin@example.de' });
  });
});
