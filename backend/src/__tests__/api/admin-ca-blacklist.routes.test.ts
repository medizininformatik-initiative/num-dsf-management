/**
 * admin-ca-blacklist.routes.test.ts – Admin API for the CA blacklist: listing with the
 * known-CA picker, adding and removing with the step-up, input validation, and refusing
 * unauthenticated and non-admin callers.
 * Dependencies: supertest, app, db, helpers/auth, helpers/allowListSites, lib/adminGrants
 */
jest.mock('../../services/totp.service', () => ({
  ...jest.requireActual('../../services/totp.service'),
  verifyTotpCode: jest.fn().mockResolvedValue(true),
}));

import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { app } from '../../app';
import { db } from '../../db/connection';
import { getTestToken } from '../helpers/auth';
import { signGrant } from '../../lib/adminGrants';
import { removeSites, seedSite, type Site } from '../helpers/allowListSites';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const adminEmail = `cabl-admin-${sfx}@imi-test.example.de`;
const adminId = uuidv4();
const URL = '/api/v1/admin/ca-blacklist';
const TOTP = { totpCode: '123456' };
let site: Site;

const adminAuth = () => ({ Authorization: `Bearer ${getTestToken(adminEmail, adminId)}` });
const subject = (tag: string) => `C=DE,O=Test CA ${sfx},CN=${tag}`;

beforeAll(async () => {
  await db('email_whitelist').insert({ id: uuidv4(), email: adminEmail, created_at: new Date() });
  await db('users').insert({
    id: adminId,
    email: adminEmail,
    totp_enabled: true,
    totp_secret: 'placeholder',
  });
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email: adminEmail,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(adminEmail, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
  site = await seedSite({ label: 'cabl-site', approval: null });
});

afterAll(async () => {
  await db('ca_blacklist').where({ added_by: adminEmail }).del();
  await db('audit_logs').where({ user_email: adminEmail }).del();
  await db('admin_grants').where({ email: adminEmail }).del();
  await db('users').where({ id: adminId }).del();
  await db('email_whitelist').where({ email: adminEmail }).del();
  await removeSites([site]);
});

describe('/api/v1/admin/ca-blacklist', () => {
  it('rejects unauthenticated callers with 401', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
  });

  it('rejects non-admins with 403 on read and write', async () => {
    const auth = { Authorization: `Bearer ${getTestToken(site.email, site.userId)}` };
    expect((await request(app).get(URL).set(auth)).status).toBe(403);
    const res = await request(app)
      .post(URL)
      .set(auth)
      .send({ subjectDn: subject('x'), ...TOTP });
    expect(res.status).toBe(403);
  });

  it('adds an entry, lists it next to the known CAs and removes it again', async () => {
    const dn = subject('Added CA');
    const added = await request(app)
      .post(URL)
      .set(adminAuth())
      .send({ subjectDn: dn, reason: 'compromised', ...TOTP });
    expect(added.status).toBe(201);
    const id = added.body.data.id as string;

    const list = await request(app).get(URL).set(adminAuth());
    expect(list.status).toBe(200);
    expect(Array.isArray(list.body.data.knownCas)).toBe(true);
    const entry = (list.body.data.blacklist as Array<{ id: string; reason: string | null }>).find(
      (r) => r.id === id,
    );
    expect(entry?.reason).toBe('compromised');

    const removed = await request(app).delete(`${URL}/${id}`).set(adminAuth()).send(TOTP);
    expect(removed.status).toBe(200);
    expect(removed.body.data.deleted).toBe(true);
    const after = await request(app).get(URL).set(adminAuth());
    expect((after.body.data.blacklist as Array<{ id: string }>).some((r) => r.id === id)).toBe(
      false,
    );
  });

  it('validates the payload with 400 VALIDATION', async () => {
    const tooShort = await request(app)
      .post(URL)
      .set(adminAuth())
      .send({ subjectDn: 'ab', ...TOTP });
    expect(tooShort.status).toBe(400);
    expect(tooShort.body.error.code).toBe('VALIDATION');
    const badFingerprint = await request(app)
      .post(URL)
      .set(adminAuth())
      .send({ subjectDn: subject('Bad FP'), fingerprint: 'xyz', ...TOTP });
    expect(badFingerprint.status).toBe(400);
  });

  it('answers 404 when removing an unknown entry', async () => {
    const res = await request(app).delete(`${URL}/${uuidv4()}`).set(adminAuth()).send(TOTP);
    expect(res.status).toBe(404);
  });

  it('refuses writes without a step-up code', async () => {
    const res = await request(app)
      .post(URL)
      .set(adminAuth())
      .send({ subjectDn: subject('No step-up') });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOTP_REQUIRED');
  });
});
