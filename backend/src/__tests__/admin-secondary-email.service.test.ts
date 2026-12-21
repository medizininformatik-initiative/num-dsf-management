/**
 * admin-secondary-email.service.test.ts – request / verify / remove of an admin's second address:
 * lower-cased unverified row, SHA-256 code in Redis (TTL 900 s, no plaintext), code mail to the new
 * address only, same-as-primary and taken rejections, 5 wrong codes delete the code, info mails to
 * the primary and audit entries without the code. Real DB and Redis, mail functions mocked.
 * Dependencies: db, redis.service, admin-secondary-email.service, notification.service (mocked)
 */
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';

jest.mock('../services/notification.service', () => ({
  sendSecondaryEmailCodeEmail: jest.fn().mockResolvedValue(undefined),
  sendSecondaryEmailNoticeEmail: jest.fn().mockResolvedValue(undefined),
}));

import { db } from '../db/connection';
import { redis } from '../services/redis.service';
import {
  SecondaryEmailError,
  deleteSecondaryEmail,
  getSecondaryEmail,
  removeSecondaryEmail,
  requestSecondaryEmail,
  verifySecondaryEmail,
} from '../services/admin-secondary-email.service';
import {
  sendSecondaryEmailCodeEmail,
  sendSecondaryEmailNoticeEmail,
} from '../services/notification.service';

const SUFFIX = uuidv4().slice(0, 8);
const A = `sec-a-${SUFFIX}@site-sec.example.de`;
const B = `sec-b-${SUFFIX}@site-sec.example.de`;
const SEC_A = `Func-A-${SUFFIX}@site-sec.example.de`;
const SEC_B = `func-b-${SUFFIX}@site-sec.example.de`;
const ctx = { ip: '203.0.113.9' };
const codeMock = sendSecondaryEmailCodeEmail as jest.Mock;
const noticeMock = sendSecondaryEmailNoticeEmail as jest.Mock;
const sha = (c: string): string => crypto.createHash('sha256').update(c).digest('hex');

async function sentCode(): Promise<string> {
  return codeMock.mock.calls[codeMock.mock.calls.length - 1][1] as string;
}

async function clean(): Promise<void> {
  await db('admin_secondary_emails').whereIn('email', [A, B]).del();
  await redis.del(`secondary-email:${A}`, `secondary-email:${B}`);
  await redis.del(`secondary-email:attempts:${A}`, `secondary-email:attempts:${B}`);
}

beforeEach(async () => {
  codeMock.mockClear();
  noticeMock.mockClear();
  await clean();
});

afterAll(async () => {
  await clean();
  await db('audit_logs').whereIn('user_email', [A, B]).del();
  await db('email_whitelist').where({ email: B }).del();
  await db.destroy();
  redis.disconnect();
});

describe('requestSecondaryEmail', () => {
  it('stores a lower-cased unverified row and a hashed code with a 900 s TTL, mails the new address', async () => {
    await requestSecondaryEmail(A, SEC_A, ctx);

    expect(await getSecondaryEmail(A)).toEqual({
      secondaryEmail: SEC_A.toLowerCase(),
      verified: false,
    });
    const code = await sentCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(codeMock).toHaveBeenCalledWith(SEC_A.toLowerCase(), code);
    expect(await redis.get(`secondary-email:${A}`)).toBe(sha(code));
    const ttl = await redis.ttl(`secondary-email:${A}`);
    expect(ttl).toBeGreaterThan(890);
    expect(ttl).toBeLessThanOrEqual(900);
    expect(noticeMock).toHaveBeenCalledWith(A, 'REQUESTED', SEC_A.toLowerCase());
  });

  it('a failing code write leaves no old code that could verify the new address', async () => {
    await requestSecondaryEmail(A, SEC_A, ctx);
    const oldCode = await sentCode();
    const spy = jest.spyOn(redis, 'setex').mockRejectedValueOnce(new Error('redis down'));
    try {
      await expect(requestSecondaryEmail(A, SEC_B, ctx)).rejects.toThrow('redis down');
    } finally {
      spy.mockRestore();
    }
    await expect(verifySecondaryEmail(A, oldCode, ctx)).rejects.toMatchObject({
      code: 'CODE_EXPIRED',
    });
    expect((await getSecondaryEmail(A))?.verified).toBe(false);
  });

  it('rejects the primary address in any case', async () => {
    await expect(requestSecondaryEmail(A, A.toUpperCase(), ctx)).rejects.toMatchObject({
      code: 'SECONDARY_EMAIL_INVALID',
    });
    expect(await getSecondaryEmail(A)).toBeNull();
  });

  it('rejects an address another admin already holds or logs in with', async () => {
    await requestSecondaryEmail(B, SEC_B, ctx);
    await expect(requestSecondaryEmail(A, SEC_B.toUpperCase(), ctx)).rejects.toBeInstanceOf(
      SecondaryEmailError,
    );
    await expect(requestSecondaryEmail(A, SEC_B, ctx)).rejects.toMatchObject({
      code: 'SECONDARY_EMAIL_TAKEN',
    });
    await db('email_whitelist').insert({
      id: uuidv4(),
      email: B,
      created_by: 'test',
      created_at: new Date(),
    });
    await expect(requestSecondaryEmail(A, B, ctx)).rejects.toMatchObject({
      code: 'SECONDARY_EMAIL_TAKEN',
    });
  });

  it('writes an audit entry without the code', async () => {
    await requestSecondaryEmail(A, SEC_A, ctx);
    const code = await sentCode();
    let rows: Array<{ diff_json: unknown }> = [];
    for (let i = 0; i < 20 && rows.length === 0; i++) {
      rows = await db('audit_logs').where({ user_email: A, resource_type: 'AUTH' });
      if (rows.length === 0) await new Promise((r) => setTimeout(r, 50));
    }
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(code);
    // The audit entry names the address (traceability) but never the code.
    expect(JSON.stringify(rows)).toContain(SEC_A.toLowerCase());
  });
});

describe('verifySecondaryEmail', () => {
  it('sets verified_at, deletes the key and mails the primary address', async () => {
    await requestSecondaryEmail(A, SEC_A, ctx);
    const code = await sentCode();
    expect(await verifySecondaryEmail(A, code, ctx)).toBe(true);
    expect(await getSecondaryEmail(A)).toEqual({
      secondaryEmail: SEC_A.toLowerCase(),
      verified: true,
    });
    expect(await redis.get(`secondary-email:${A}`)).toBeNull();
    expect(noticeMock).toHaveBeenCalledWith(A, 'ADDED', SEC_A.toLowerCase());
  });

  it('returns false for a wrong code and expires the code after 5 wrong attempts', async () => {
    await requestSecondaryEmail(A, SEC_A, ctx);
    const code = await sentCode();
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) expect(await verifySecondaryEmail(A, wrong, ctx)).toBe(false);
    await expect(verifySecondaryEmail(A, wrong, ctx)).rejects.toMatchObject({
      code: 'CODE_EXPIRED',
    });
    expect(await redis.get(`secondary-email:${A}`)).toBeNull();
    await expect(verifySecondaryEmail(A, code, ctx)).rejects.toMatchObject({
      code: 'CODE_EXPIRED',
    });
    expect((await getSecondaryEmail(A))?.verified).toBe(false);
  });
});

describe('deleteSecondaryEmail', () => {
  it('drops the row and the pending code without mailing', async () => {
    await requestSecondaryEmail(A, SEC_A, ctx);
    noticeMock.mockClear();
    await deleteSecondaryEmail(A);
    expect(await getSecondaryEmail(A)).toBeNull();
    expect(await redis.get(`secondary-email:${A}`)).toBeNull();
    expect(noticeMock).not.toHaveBeenCalled();
  });
});

describe('removeSecondaryEmail', () => {
  it('deletes the row and mails the primary address', async () => {
    await requestSecondaryEmail(A, SEC_A, ctx);
    await removeSecondaryEmail(A, ctx);
    expect(await getSecondaryEmail(A)).toBeNull();
    expect(await redis.get(`secondary-email:${A}`)).toBeNull();
    expect(noticeMock).toHaveBeenCalledWith(A, 'REMOVED', SEC_A.toLowerCase());
  });

  it('does nothing when there is no second address', async () => {
    await removeSecondaryEmail(A, ctx);
    expect(noticeMock).not.toHaveBeenCalled();
  });
});
