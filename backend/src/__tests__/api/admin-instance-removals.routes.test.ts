/**
 * admin-instance-removals.routes.test.ts – Admin API for removing a whole site with two
 * admins: listing, requesting (validation, unknown instance, duplicate), the requester-only
 * cancel, the cross-site confirm rule, and 401/403 for callers without admin rights.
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
const URL = '/api/v1/admin/instance-removals';
const TOTP = { totpCode: '123456' };

interface Admin {
  email: string;
  id: string;
}
const adminA: Admin = { email: `rmr-a-${sfx}@uni-a.example.de`, id: uuidv4() };
const adminA2: Admin = { email: `rmr-a2-${sfx}@uni-a.example.de`, id: uuidv4() };
const adminB: Admin = { email: `rmr-b-${sfx}@uni-b.example.de`, id: uuidv4() };
const admins = [adminA, adminA2, adminB];
const sites: Site[] = [];

const auth = (a: Admin) => ({ Authorization: `Bearer ${getTestToken(a.email, a.id)}` });
const open = (a: Admin, instanceId: string, reason = 'site leaves the network') =>
  request(app)
    .post(URL)
    .set(auth(a))
    .send({ instanceId, reason, ...TOTP });

async function seedAdmin(a: Admin): Promise<void> {
  await db('email_whitelist').insert({ id: uuidv4(), email: a.email, created_at: new Date() });
  await db('users').insert({
    id: a.id,
    email: a.email,
    totp_enabled: true,
    totp_secret: 'placeholder',
  });
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email: a.email,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(a.email, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
}

async function newSite(label: string): Promise<Site> {
  const s = await seedSite({ label, approval: null });
  sites.push(s);
  return s;
}

beforeAll(async () => {
  for (const a of admins) await seedAdmin(a);
});

afterAll(async () => {
  const ids = sites.map((s) => s.instanceId);
  if (ids.length) await db('instance_removal_requests').whereIn('instance_id', ids).del();
  const emails = admins.map((a) => a.email);
  await db('bundle_versions').whereIn('triggered_by_email', emails).del();
  await db('audit_logs').whereIn('user_email', emails).del();
  await db('admin_grants').whereIn('email', emails).del();
  await db('users')
    .whereIn(
      'id',
      admins.map((a) => a.id),
    )
    .del();
  await db('email_whitelist').whereIn('email', emails).del();
  await removeSites(sites);
});

describe('/api/v1/admin/instance-removals', () => {
  it('refuses unauthenticated callers (401) and non-admins (403)', async () => {
    const site = await newSite('rmr-plain');
    expect((await request(app).get(URL)).status).toBe(401);
    const plain = { Authorization: `Bearer ${getTestToken(site.email, site.userId)}` };
    expect((await request(app).get(URL).set(plain)).status).toBe(403);
    const res = await request(app)
      .post(URL)
      .set(plain)
      .send({ instanceId: site.instanceId, reason: 'nope', ...TOTP });
    expect(res.status).toBe(403);
  });

  it('opens a request, lists it, rejects a duplicate and lets only the requester cancel', async () => {
    const site = await newSite('rmr-flow');
    const created = await open(adminA, site.instanceId);
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('PENDING');
    const id = created.body.data.id as string;

    const list = await request(app).get(URL).set(auth(adminB));
    expect(list.status).toBe(200);
    expect((list.body.data as Array<{ id: string }>).some((r) => r.id === id)).toBe(true);

    const dup = await open(adminB, site.instanceId);
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('REQUEST_ALREADY_PENDING');

    const foreignCancel = await request(app)
      .post(`${URL}/${id}/cancel`)
      .set(auth(adminB))
      .send(TOTP);
    expect(foreignCancel.status).toBe(403);
    expect(foreignCancel.body.error.code).toBe('NOT_REQUESTER');

    const cancel = await request(app).post(`${URL}/${id}/cancel`).set(auth(adminA)).send(TOTP);
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.ok).toBe(true);
    const again = await request(app).post(`${URL}/${id}/cancel`).set(auth(adminA)).send(TOTP);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOT_PENDING');
  });

  it('refuses a confirm by the requester or an admin of the same site', async () => {
    const site = await newSite('rmr-confirm');
    const id = (await open(adminA, site.instanceId)).body.data.id as string;
    const self = await request(app).post(`${URL}/${id}/confirm`).set(auth(adminA)).send(TOTP);
    expect(self.status).toBe(403);
    expect(self.body.error.code).toBe('SELF_CONFIRM');
    const sameSite = await request(app).post(`${URL}/${id}/confirm`).set(auth(adminA2)).send(TOTP);
    expect(sameSite.status).toBe(403);
    expect(sameSite.body.error.code).toBe('SAME_SITE');
  });

  it('refuses the confirm once the requester is no longer an active admin', async () => {
    const site = await newSite('rmr-locked');
    const id = (await open(adminA, site.instanceId)).body.data.id as string;
    await db('email_whitelist').where({ email: adminA.email }).update({ locked_at: new Date() });
    const res = await request(app).post(`${URL}/${id}/confirm`).set(auth(adminB)).send(TOTP);
    await db('email_whitelist').where({ email: adminA.email }).update({ locked_at: null });
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({
      code: 'REQUESTER_NOT_ADMIN',
      message: 'The requester is no longer an active admin.',
    });
    const row = await db('instance_removal_requests').where({ id }).first();
    expect(row.status).toBe('PENDING');
    const instance = await db('instances').where({ id: site.instanceId }).first();
    expect(instance.removed_at).toBeNull();
  });

  it('answers 404 for an unknown instance or request', async () => {
    const unknownInstance = await open(adminA, uuidv4());
    expect(unknownInstance.status).toBe(404);
    expect(unknownInstance.body.error.code).toBe('INSTANCE_NOT_FOUND');
    const unknownRequest = await request(app)
      .post(`${URL}/${uuidv4()}/confirm`)
      .set(auth(adminB))
      .send(TOTP);
    expect(unknownRequest.status).toBe(404);
    expect(unknownRequest.body.error.code).toBe('NOT_FOUND');
  });

  it('validates the payload', async () => {
    const badId = await request(app)
      .post(URL)
      .set(auth(adminA))
      .send({ instanceId: 'not-a-uuid', reason: 'long enough', ...TOTP });
    expect(badId.status).toBe(400);
    const shortReason = await request(app)
      .post(URL)
      .set(auth(adminA))
      .send({ instanceId: uuidv4(), reason: 'x', ...TOTP });
    expect(shortReason.status).toBe(400);
  });

  it('refuses writes without a step-up code', async () => {
    const res = await request(app)
      .post(URL)
      .set(auth(adminA))
      .send({ instanceId: uuidv4(), reason: 'long enough' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOTP_REQUIRED');
  });
});
