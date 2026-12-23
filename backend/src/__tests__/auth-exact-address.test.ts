/**
 * auth-exact-address.test.ts – A login code is only sent to, and only accepted
 * for, exactly the stored address. The database collation compares without
 * accents, so both steps run against the real database.
 * Dependencies: db, redis.service, mail.service (mocked), lib/logger, auth.service
 */
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';

jest.mock('../services/mail.service', () => ({
  __esModule: true,
  sendOtpEmail: jest.fn().mockResolvedValue(undefined),
}));

import { db } from '../db/connection';
import { redis, setOtp } from '../services/redis.service';
import { sendOtpEmail } from '../services/mail.service';
import { logger } from '../lib/logger';
import { requestOtp, verifyOtpAndGetTempToken } from '../services/auth.service';

const sfx = uuidv4().slice(0, 8);
const stored = `exact-${sfx}@example.de`;
const variant = `exact-${sfx}@exämple.de`;
const otherStored = `exact2-${sfx}@exämple.de`;
const otherTyped = `exact2-${sfx}@example.de`;
const all = [stored, variant, otherStored, otherTyped];
const ip = '203.0.113.77';

async function storeOtp(email: string): Promise<string> {
  const code = '123456';
  await setOtp(email, crypto.createHash('sha256').update(code).digest('hex'), 600);
  return code;
}

beforeAll(async () => {
  await db('email_whitelist').insert({
    id: uuidv4(),
    email: stored,
    created_by: 'test',
    created_at: new Date(),
  });
  await db('users').insert([
    { id: uuidv4(), email: stored, totp_enabled: true, created_at: new Date() },
    { id: uuidv4(), email: otherStored, totp_enabled: true, created_at: new Date() },
  ]);
});

afterAll(async () => {
  await Promise.all(all.map((e) => redis.del(`otp:${e}`)));
  await db('users').whereIn('email', [stored, otherStored]).del();
  await db('email_whitelist').where({ email: stored }).del();
});

it('the collation treats the accent variant as the same row', async () => {
  expect(await db('email_whitelist').where({ email: variant }).first()).toBeDefined();
});

describe('requestOtp', () => {
  it('treats an accent variant as not whitelisted: no code, no mail, FAILED_LOGIN', async () => {
    await expect(requestOtp(variant, ip)).rejects.toThrow('NOT_WHITELISTED');

    expect(sendOtpEmail).not.toHaveBeenCalled();
    expect(await redis.get(`otp:${variant}`)).toBeNull();
    const audit = await db('audit_logs')
      .whereRaw('BINARY user_email = ?', [variant])
      .where({ operation: 'FAILED_LOGIN' });
    expect(audit).toHaveLength(1);
  });

  it('still accepts the stored address in another letter case and with spaces', async () => {
    await requestOtp(`  ${stored.toUpperCase()} `, ip);
    expect(sendOtpEmail).toHaveBeenCalledWith(stored, expect.stringMatching(/^\d{6}$/));
  });
});

describe('verifyOtpAndGetTempToken', () => {
  it.each([
    ['typed with an accent', variant],
    ['stored with an accent', otherTyped],
  ])(
    'fails like a wrong code when the user row differs from the address (%s)',
    async (_, typed) => {
      const error = jest.spyOn(logger, 'error');
      const code = await storeOtp(typed);

      await expect(verifyOtpAndGetTempToken(typed, code, ip)).rejects.toThrow('INVALID_OTP');

      expect(error).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls)).not.toContain(code);
      error.mockRestore();
    },
  );

  it('accepts the exact stored address', async () => {
    const code = await storeOtp(stored);
    await expect(verifyOtpAndGetTempToken(stored, code, ip)).resolves.toHaveProperty('tempToken');
  });
});
