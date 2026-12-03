/**
 * me-mail-preferences.routes.test.ts – GET/PUT /api/v1/me/mail-preferences for the signed-in
 * admin: defaults, switching an event off, audit entry, the last-recipient guard (409),
 * input validation (400) and the 403 for non-admins and organization-scoped sessions.
 * Other verified admins in the shared test DB are muted for NEW_REQUEST in the 409 test and
 * restored afterwards.
 * Dependencies: supertest, app, db, getTestToken, signGrant, listVerifiedAdminEmails, auth.service
 */
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { app } from '../../app';
import { db } from '../../db/connection';
import { getTestToken } from '../helpers/auth';
import { listVerifiedAdminEmails, signGrant } from '../../lib/adminGrants';
import { createTokenPair } from '../../services/auth.service';

const SUFFIX = uuidv4().slice(0, 8);
const ADMIN_EMAIL = `mailpref-api-${SUFFIX}@site-mp-${SUFFIX}.example.de`;
const ADMIN_ID = uuidv4();
const PLAIN_EMAIL = `mailpref-plain-${SUFFIX}@site-mp-${SUFFIX}.example.de`;
const PLAIN_ID = uuidv4();
const URL = '/api/v1/me/mail-preferences';
const auth = (email: string, id: string) => ({
  Authorization: `Bearer ${getTestToken(email, id)}`,
});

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
  await db('admin_mail_preferences').where({ email: ADMIN_EMAIL }).del();
});

afterAll(async () => {
  await db('audit_logs').where({ user_email: ADMIN_EMAIL }).del();
  await db('admin_grants').where({ email: ADMIN_EMAIL }).del();
  await db('users').whereIn('id', [ADMIN_ID, PLAIN_ID]).del();
  await db('email_whitelist').whereIn('email', [ADMIN_EMAIL, PLAIN_EMAIL]).del();
  await db.destroy();
});

describe('/api/v1/me/mail-preferences', () => {
  it('returns every event enabled by default', async () => {
    const res = await request(app).get(URL).set(auth(ADMIN_EMAIL, ADMIN_ID));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      NEW_REQUEST: true,
      REMINDER: true,
      FIRST_APPROVAL: true,
      RESULT: true,
    });
  });

  it('switches an event off, shows it on GET and writes an audit entry', async () => {
    const put = await request(app)
      .put(URL)
      .set(auth(ADMIN_EMAIL, ADMIN_ID))
      .send({ event: 'RESULT', enabled: false });
    expect(put.status).toBe(200);
    expect(put.body.data.RESULT).toBe(false);

    const get = await request(app).get(URL).set(auth(ADMIN_EMAIL, ADMIN_ID));
    expect(get.body.data.RESULT).toBe(false);
    expect(get.body.data.NEW_REQUEST).toBe(true);

    // The audit write is not awaited by the route.
    let row: { diff_json: unknown } | undefined;
    for (let i = 0; i < 20 && !row; i++) {
      row = await db('audit_logs')
        .where({ user_email: ADMIN_EMAIL, resource_type: 'AUTH', operation: 'UPDATE' })
        .first();
      if (!row) await new Promise((r) => setTimeout(r, 50));
    }
    expect(row).toBeTruthy();
    const diff = typeof row!.diff_json === 'string' ? JSON.parse(row!.diff_json) : row!.diff_json;
    expect(diff).toEqual({ action: 'mail_preference', event: 'RESULT', enabled: false });
  });

  it('answers 409 LAST_RECIPIENT when no other admin would receive the event', async () => {
    const others = (await listVerifiedAdminEmails())
      .map((e) => e.toLowerCase())
      .filter((e) => e !== ADMIN_EMAIL);
    const prior: Array<{ email: string; event: string; enabled: number | boolean }> = others.length
      ? await db('admin_mail_preferences')
          .whereIn('email', others)
          .andWhere({ event: 'NEW_REQUEST' })
          .select('email', 'event', 'enabled')
      : [];
    for (const email of others) {
      await db('admin_mail_preferences')
        .insert({ email, event: 'NEW_REQUEST', enabled: false })
        .onConflict(['email', 'event'])
        .merge();
    }
    try {
      const res = await request(app)
        .put(URL)
        .set(auth(ADMIN_EMAIL, ADMIN_ID))
        .send({ event: 'NEW_REQUEST', enabled: false });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('LAST_RECIPIENT');
    } finally {
      if (others.length) {
        await db('admin_mail_preferences')
          .whereIn('email', others)
          .andWhere({ event: 'NEW_REQUEST' })
          .del();
      }
      for (const r of prior) {
        await db('admin_mail_preferences').insert({ ...r, enabled: Boolean(r.enabled) });
      }
    }
  });

  it.each([
    [{ event: 'FOO', enabled: false }],
    [{ event: 'RESULT', enabled: 'no' }],
    [{ event: 'RESULT' }],
    [{}],
  ])('answers 400 VALIDATION for %j', async (body) => {
    const res = await request(app).put(URL).set(auth(ADMIN_EMAIL, ADMIN_ID)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION');
  });

  it('answers 403 for a signed-in user who is not an admin', async () => {
    const get = await request(app).get(URL).set(auth(PLAIN_EMAIL, PLAIN_ID));
    expect(get.status).toBe(403);
    const put = await request(app)
      .put(URL)
      .set(auth(PLAIN_EMAIL, PLAIN_ID))
      .send({ event: 'RESULT', enabled: false });
    expect(put.status).toBe(403);
  });

  it('answers 403 for an organization-scoped session', async () => {
    const token = (
      await createTokenPair({
        id: ADMIN_ID,
        email: ADMIN_EMAIL,
        totpEnabled: false,
        authMethod: 'cert',
        scopeInstanceId: uuidv4(),
      })
    ).accessToken;
    const res = await request(app).get(URL).set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(403);
  });

  it('answers 401 without a session', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
  });
});
