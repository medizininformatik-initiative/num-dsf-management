/**
 * contact-verification.service.test.ts – e-mail verification of contacts: token
 * issue on create/update/resend, one-time confirm, expiry and changed-address rejection.
 * DB and Redis are real; the mail sender is mocked.
 * Dependencies: db/connection, redis.service, contacts.service, contact-verification.service
 */
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { redis } from '../services/redis.service';

const sendMock = jest.fn<Promise<void>, [string, { verifyUrl: string; orgName: string }]>();
jest.mock('../services/notification.service', () => ({
  sendContactVerificationEmail: (...args: [string, { verifyUrl: string; orgName: string }]) =>
    sendMock(...args),
}));

import { createContact, updateContact, resendVerification } from '../services/contacts.service';
import {
  confirmContactVerification,
  CONTACT_VERIFY_TTL_SEC,
} from '../services/contact-verification.service';

const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const tokenOf = (call: number) =>
  new URL(sendMock.mock.calls[call][1].verifyUrl).searchParams.get('token') as string;

describe('contact e-mail verification', () => {
  const org = `cv-${Date.now()}-${uuidv4().slice(0, 8)}.example.de`;
  const instanceId = uuidv4();
  const userId = uuidv4();
  const created: string[] = [];

  beforeAll(async () => {
    await db('users').insert({
      id: userId,
      email: `${userId}@example.de`,
      totp_enabled: false,
      created_at: new Date(),
    });
    await db('instances').insert({
      id: instanceId,
      user_id: userId,
      label: 'cv',
      created_at: new Date(),
    });
    await db('organizations').insert({
      identifier: org,
      instance_id: instanceId,
      name: 'Verify Org',
      active: 1,
      email: 'org@example.de',
      address_line: 'x',
      postal_code: '0',
      city: 'x',
      country_code: 'DE',
      created_at: new Date(),
      updated_at: new Date(),
    });
  });

  beforeEach(() => {
    sendMock.mockReset();
    sendMock.mockResolvedValue(undefined);
  });

  afterAll(async () => {
    try {
      for (const id of created) await redis.del(`contactverify:contact:${id}`);
      await db('contacts').where({ organization_id: org }).del();
    } finally {
      await db('organizations').where({ identifier: org }).del();
      await db('instances').where({ id: instanceId }).del();
      await db('users').where({ id: userId }).del();
    }
  });

  async function newContact(email = 'a@example.de') {
    const c = await createContact(instanceId, { types: ['MEDIC'], email }, 'u@example.de', '::1');
    created.push(c.id);
    return c;
  }

  it('create mails a link naming the organization and stores only the hash with a 7 day TTL', async () => {
    const c = await newContact();
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0]).toBe('a@example.de');
    expect(sendMock.mock.calls[0][1].orgName).toBe('Verify Org');
    const token = tokenOf(0);
    expect(await redis.get(`contactverify:${token}`)).toBeNull();
    const stored = JSON.parse((await redis.get(`contactverify:${hash(token)}`)) as string);
    expect(stored).toEqual({ contactId: c.id, email: 'a@example.de' });
    const ttl = await redis.ttl(`contactverify:${hash(token)}`);
    expect(ttl).toBeGreaterThan(CONTACT_VERIFY_TTL_SEC - 60);
    expect(ttl).toBeLessThanOrEqual(CONTACT_VERIFY_TTL_SEC);
  });

  it('a mail failure does not fail create', async () => {
    sendMock.mockRejectedValue(new Error('smtp down'));
    const c = await newContact('b@example.de');
    expect(c.email).toBe('b@example.de');
  });

  it('confirm validates the contact once and writes an audit entry without the address', async () => {
    const c = await newContact('c@example.de');
    const token = tokenOf(0);
    await expect(confirmContactVerification(token, '::1')).resolves.toEqual({
      organizationName: 'Verify Org',
    });
    expect((await db('contacts').where({ id: c.id }).first()).email_validated).toBe(1);
    const log = await db('audit_logs')
      .where({ resource_id: c.id, user_email: 'contact-verification' })
      .first();
    expect(log.operation).toBe('UPDATE');
    expect(JSON.stringify(log.diff_json)).not.toContain('example.de');
    await expect(confirmContactVerification(token, '::1')).rejects.toThrow(
      'TOKEN_INVALID_OR_EXPIRED',
    );
  });

  it('rejects an unknown or expired token', async () => {
    await expect(confirmContactVerification('x'.repeat(43), '::1')).rejects.toThrow(
      'TOKEN_INVALID_OR_EXPIRED',
    );
    const c = await newContact('d@example.de');
    const token = tokenOf(0);
    await redis.del(`contactverify:${hash(token)}`);
    await expect(confirmContactVerification(token, '::1')).rejects.toThrow(
      'TOKEN_INVALID_OR_EXPIRED',
    );
    expect((await db('contacts').where({ id: c.id }).first()).email_validated).toBe(0);
  });

  it('resend invalidates the previous token', async () => {
    const c = await newContact('e@example.de');
    const first = tokenOf(0);
    await resendVerification(instanceId, c.id, 'u@example.de', '::1');
    expect(sendMock).toHaveBeenCalledTimes(2);
    const second = tokenOf(1);
    expect(second).not.toBe(first);
    await expect(confirmContactVerification(first, '::1')).rejects.toThrow(
      'TOKEN_INVALID_OR_EXPIRED',
    );
    await expect(confirmContactVerification(second, '::1')).resolves.toBeDefined();
  });

  it('resend surfaces a mail failure', async () => {
    const c = await newContact('f@example.de');
    sendMock.mockRejectedValue(new Error('smtp down'));
    await expect(resendVerification(instanceId, c.id, 'u@example.de', '::1')).rejects.toThrow(
      'MAIL_SEND_FAILED',
    );
  });

  it('changing the address resets validation and issues a new token; same address does not', async () => {
    const c = await newContact('g@example.de');
    await confirmContactVerification(tokenOf(0), '::1');
    sendMock.mockClear();

    await updateContact(
      instanceId,
      c.id,
      { name: 'Dr G', email: 'G@example.de' },
      'u@example.de',
      '::1',
    );
    expect(sendMock).not.toHaveBeenCalled();
    expect((await db('contacts').where({ id: c.id }).first()).email_validated).toBe(1);

    await updateContact(instanceId, c.id, { email: 'g2@example.de' }, 'u@example.de', '::1');
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock.mock.calls[0][0]).toBe('g2@example.de');
    expect((await db('contacts').where({ id: c.id }).first()).email_validated).toBe(0);
  });

  it('rejects a token issued for an address that was changed afterwards', async () => {
    const c = await newContact('h@example.de');
    const token = tokenOf(0);
    await db('contacts').where({ id: c.id }).update({ email: 'h2@example.de' });
    await expect(confirmContactVerification(token, '::1')).rejects.toThrow(
      'TOKEN_INVALID_OR_EXPIRED',
    );
    expect((await db('contacts').where({ id: c.id }).first()).email_validated).toBe(0);
  });
});
