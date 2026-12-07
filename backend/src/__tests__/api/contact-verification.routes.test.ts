/**
 * contact-verification.routes.test.ts – POST /api/v1/contact-verification/confirm:
 * body validation, success shape and the generic failure answer. The service and the
 * Redis-backed limiter are mocked (the limiter is exercised by its own bucket in prod).
 * Dependencies: supertest, app, contact-verification.service (mocked)
 */
import request from 'supertest';

const confirmMock = jest.fn();
jest.mock('../../services/contact-verification.service', () => ({
  confirmContactVerification: (...a: unknown[]) => confirmMock(...a),
  sendContactVerification: jest.fn(),
  CONTACT_VERIFY_TTL_SEC: 604800,
}));
jest.mock('../../middleware/rateLimit.middleware', () => {
  const actual = jest.requireActual('../../middleware/rateLimit.middleware');
  return {
    ...actual,
    contactVerifyRateLimit: (_q: unknown, _s: unknown, next: () => void) => next(),
  };
});

import { app } from '../../app';

const URL = '/api/v1/contact-verification/confirm';
const TOKEN = 'a'.repeat(43);

describe('POST /contact-verification/confirm', () => {
  beforeEach(() => confirmMock.mockReset());

  it('rejects a missing or malformed token with 400 VALIDATION', async () => {
    for (const body of [{}, { token: 5 }, { token: 'short' }, { token: 'x'.repeat(500) }]) {
      const res = await request(app).post(URL).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION');
    }
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it('returns the organization name without any login', async () => {
    confirmMock.mockResolvedValue({ organizationName: 'Org' });
    const res = await request(app).post(URL).send({ token: TOKEN });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ organizationName: 'Org' });
    expect(confirmMock).toHaveBeenCalledWith(TOKEN, expect.any(String));
  });

  it('answers 400 TOKEN_INVALID_OR_EXPIRED for a bad token', async () => {
    confirmMock.mockRejectedValue(new Error('TOKEN_INVALID_OR_EXPIRED'));
    const res = await request(app).post(URL).send({ token: TOKEN });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOKEN_INVALID_OR_EXPIRED');
  });

  it('does not confirm on GET', async () => {
    const res = await request(app).get(`${URL}?token=${TOKEN}`);
    expect(res.status).toBe(404);
    expect(confirmMock).not.toHaveBeenCalled();
  });
});
