/**
 * me-secondary-email.routes.test.ts – /api/v1/me/secondary-email: GET null, PUT with step-up
 * (400 on bad body / primary address, 409 when taken, 401-class without a TOTP code), POST /verify
 * (400 CODE_INVALID, 400 on a non-6-digit code, success), DELETE, and 403 for non-admins. Mail
 * functions and the TOTP check are mocked.
 * Dependencies: supertest, app, db, getTestToken, signGrant, notification.service (mocked)
 */
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';

jest.mock('../../services/totp.service', () => ({
  ...jest.requireActual('../../services/totp.service'),
  verifyTotpCode: jest.fn().mockResolvedValue(true),
}));
jest.mock('../../services/notification.service', () => ({
  sendSecondaryEmailCodeEmail: jest.fn().mockResolvedValue(undefined),
  sendSecondaryEmailNoticeEmail: jest.fn().mockResolvedValue(undefined),
}));

import { app } from '../../app';
import { db } from '../../db/connection';
import { redis } from '../../services/redis.service';
import { getTestToken } from '../helpers/auth';
import { signGrant } from '../../lib/adminGrants';
import { sendSecondaryEmailCodeEmail } from '../../services/notification.service';

const SUFFIX = uuidv4().slice(0, 8);
const ADMIN_EMAIL = `secapi-${SUFFIX}@site-sa.example.de`;
const ADMIN_ID = uuidv4();
const PLAIN_EMAIL = `secapi-plain-${SUFFIX}@site-sa.example.de`;
const PLAIN_ID = uuidv4();
const OTHER = `secapi-other-${SUFFIX}@site-sa.example.de`;
const SECONDARY = `secapi-func-${SUFFIX}@func.example.de`;
const URL = '/api/v1/me/secondary-email';
const auth = (email: string, id: string) => ({
  Authorization: `Bearer ${getTestToken(email, id)}`,
});
const codeMock = sendSecondaryEmailCodeEmail as jest.Mock;

beforeAll(async () => {
  for (const [id, email] of [
    [ADMIN_ID, ADMIN_EMAIL],
    [PLAIN_ID, PLAIN_EMAIL],
  ]) {
    await db('email_whitelist').insert({
      id: uuidv4(),
      email,
      created_by: 'test',
      created_at: new Date(),
    });
    await db('users').insert({
      id,
      email,
      totp_enabled: true,
      totp_secret: 'placeholder',
      created_at: new Date(),
    });
  }
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email: ADMIN_EMAIL,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(ADMIN_EMAIL, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
});

afterEach(async () => {
  await db('admin_secondary_emails').whereIn('email', [ADMIN_EMAIL, OTHER]).del();
  await redis.del(`secondary-email:${ADMIN_EMAIL}`, `secondary-email:attempts:${ADMIN_EMAIL}`);
});

afterAll(async () => {
  await db('audit_logs').where({ user_email: ADMIN_EMAIL }).del();
  await db('admin_grants').where({ email: ADMIN_EMAIL }).del();
  await db('users').whereIn('id', [ADMIN_ID, PLAIN_ID]).del();
  await db('email_whitelist').whereIn('email', [ADMIN_EMAIL, PLAIN_EMAIL]).del();
  await db.destroy();
  redis.disconnect();
});

const put = (body: object) =>
  request(app)
    .put(URL)
    .set(auth(ADMIN_EMAIL, ADMIN_ID))
    .send({ totpCode: '123456', ...body });

describe('/api/v1/me/secondary-email', () => {
  it('returns null data when no second address is set', async () => {
    const res = await request(app).get(URL).set(auth(ADMIN_EMAIL, ADMIN_ID));
    expect(res.status).toBe(200);
    expect(res.body.data).toBeNull();
  });

  it('403 for a non-admin on every method', async () => {
    const h = auth(PLAIN_EMAIL, PLAIN_ID);
    expect((await request(app).get(URL).set(h)).status).toBe(403);
    expect(
      (await request(app).put(URL).set(h).send({ secondaryEmail: SECONDARY, totpCode: '123456' }))
        .status,
    ).toBe(403);
    expect((await request(app).post(`${URL}/verify`).set(h).send({ code: '123456' })).status).toBe(
      403,
    );
    expect((await request(app).delete(URL).set(h).send({ totpCode: '123456' })).status).toBe(403);
  });

  it('PUT without a TOTP code is refused', async () => {
    const res = await request(app)
      .put(URL)
      .set(auth(ADMIN_EMAIL, ADMIN_ID))
      .send({ secondaryEmail: SECONDARY });
    expect(res.status).toBe(400);
    expect(codeMock).not.toHaveBeenCalled();
  });

  it.each([[{ secondaryEmail: 'nope' }], [{}]])('PUT answers 400 VALIDATION for %j', async (b) => {
    const res = await put(b);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION');
  });

  it('PUT rejects the primary address with 400 SECONDARY_EMAIL_INVALID', async () => {
    const res = await put({ secondaryEmail: ADMIN_EMAIL.toUpperCase() });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SECONDARY_EMAIL_INVALID');
  });

  it('PUT answers 409 SECONDARY_EMAIL_TAKEN when another admin holds the address', async () => {
    await db('admin_secondary_emails').insert({ email: OTHER, secondary_email: SECONDARY });
    const res = await put({ secondaryEmail: SECONDARY });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('SECONDARY_EMAIL_TAKEN');
  });

  it('PUT stores the address unverified; a wrong code is CODE_INVALID, the right one verifies', async () => {
    codeMock.mockClear();
    expect((await put({ secondaryEmail: SECONDARY })).status).toBe(204);
    const get = await request(app).get(URL).set(auth(ADMIN_EMAIL, ADMIN_ID));
    expect(get.body.data).toEqual({ secondaryEmail: SECONDARY, verified: false });

    const code = codeMock.mock.calls[0][1] as string;
    const wrong = code === '000000' ? '111111' : '000000';
    const bad = await request(app)
      .post(`${URL}/verify`)
      .set(auth(ADMIN_EMAIL, ADMIN_ID))
      .send({ code: wrong });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('CODE_INVALID');

    const short = await request(app)
      .post(`${URL}/verify`)
      .set(auth(ADMIN_EMAIL, ADMIN_ID))
      .send({ code: '12' });
    expect(short.status).toBe(400);
    expect(short.body.error.code).toBe('VALIDATION');

    const ok = await request(app)
      .post(`${URL}/verify`)
      .set(auth(ADMIN_EMAIL, ADMIN_ID))
      .send({ code });
    expect(ok.status).toBe(200);
    const after = await request(app).get(URL).set(auth(ADMIN_EMAIL, ADMIN_ID));
    expect(after.body.data.verified).toBe(true);
  });

  it('POST /verify without a pending code answers CODE_EXPIRED', async () => {
    const res = await request(app)
      .post(`${URL}/verify`)
      .set(auth(ADMIN_EMAIL, ADMIN_ID))
      .send({ code: '123456' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CODE_EXPIRED');
  });

  it('DELETE removes the address and needs a TOTP code', async () => {
    await put({ secondaryEmail: SECONDARY });
    const noCode = await request(app).delete(URL).set(auth(ADMIN_EMAIL, ADMIN_ID)).send({});
    expect(noCode.status).toBe(400);
    const res = await request(app)
      .delete(URL)
      .set(auth(ADMIN_EMAIL, ADMIN_ID))
      .send({ totpCode: '123456' });
    expect(res.status).toBe(204);
    const get = await request(app).get(URL).set(auth(ADMIN_EMAIL, ADMIN_ID));
    expect(get.body.data).toBeNull();
  });
});
