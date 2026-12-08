/**
 * admin-bundle-versions.routes.test.ts – Admin read API of the bundle history: paginated
 * list with its meta, single version, raw download with signature headers, diff of two
 * versions, plus the 401/403/404 and validation paths including the restore request payload.
 * Dependencies: supertest, app, db, bundle-versions.service, helpers/auth,
 *               helpers/allowListSites, lib/adminGrants
 */
jest.mock('../../services/totp.service', () => ({
  ...jest.requireActual('../../services/totp.service'),
  verifyTotpCode: jest.fn().mockResolvedValue(true),
}));

import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { app } from '../../app';
import { db } from '../../db/connection';
import { createSnapshot } from '../../services/bundle-versions.service';
import { getTestToken } from '../helpers/auth';
import { signGrant } from '../../lib/adminGrants';
import { removeSites, seedSite, type Site } from '../helpers/allowListSites';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const adminEmail = `bver-admin-${sfx}@imi-test.example.de`;
const adminId = uuidv4();
const URL = '/api/v1/admin/bundle-versions';
const TOTP = { totpCode: '123456' };
const versionIds: string[] = [];
let site: Site;
let idA = '';
let idB = '';

const adminAuth = () => ({ Authorization: `Bearer ${getTestToken(adminEmail, adminId)}` });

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
  site = await seedSite({ label: 'bver-site', approval: null });
  for (const note of ['first', 'second']) {
    const s = await createSnapshot({
      triggeredBy: 'MANUAL',
      triggeredByEmail: adminEmail,
      notes: `${note} ${sfx}`,
    });
    versionIds.push(s.id);
  }
  [idA, idB] = versionIds;
});

afterAll(async () => {
  await db('bundle_restore_requests').where({ requested_by: adminEmail }).del();
  await db('bundle_versions').where({ triggered_by_email: adminEmail }).del();
  await db('audit_logs').where({ user_email: adminEmail }).del();
  await db('admin_grants').where({ email: adminEmail }).del();
  await db('users').where({ id: adminId }).del();
  await db('email_whitelist').where({ email: adminEmail }).del();
  await removeSites([site]);
});

describe('/api/v1/admin/bundle-versions', () => {
  it('refuses unauthenticated callers (401) and non-admins (403)', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    const auth = { Authorization: `Bearer ${getTestToken(site.email, site.userId)}` };
    expect((await request(app).get(URL).set(auth)).status).toBe(403);
    expect((await request(app).get(`${URL}/${idA}`).set(auth)).status).toBe(403);
  });

  it('lists versions newest first with pagination meta', async () => {
    const res = await request(app).get(`${URL}?page=1&limit=2`).set(adminAuth());
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta.page).toBe(1);
    expect(res.body.meta.limit).toBe(2);
    expect(res.body.meta.pages).toBe(Math.ceil(res.body.meta.total / 2));
    const numbers = (res.body.data as Array<{ version_number: number }>).map(
      (v) => v.version_number,
    );
    expect(numbers[0]).toBeGreaterThan(numbers[1]);
  });

  it('rejects an out-of-range page or limit', async () => {
    const res = await request(app).get(`${URL}?limit=1000`).set(adminAuth());
    expect(res.status).toBe(400);
    expect((await request(app).get(`${URL}?page=0`).set(adminAuth())).status).toBe(400);
  });

  it('returns a single version and answers 404 for an unknown id', async () => {
    const res = await request(app).get(`${URL}/${idA}`).set(adminAuth());
    expect(res.status).toBe(200);
    expect(res.body.data.id).toBe(idA);
    const missing = await request(app).get(`${URL}/${uuidv4()}`).set(adminAuth());
    expect(missing.status).toBe(404);
  });

  it('downloads the raw bundle with signature and hash headers', async () => {
    const res = await request(app).get(`${URL}/${idA}/download`).set(adminAuth());
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/fhir+json');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="dsf-bundle-v\d+\.json"$/,
    );
    expect(res.headers['x-bundle-signature']).toBeTruthy();
    expect(res.headers['x-content-hash']).toBeTruthy();
    expect((await request(app).get(`${URL}/${uuidv4()}/download`).set(adminAuth())).status).toBe(
      404,
    );
  });

  it('diffs two versions and answers 404 when one is unknown', async () => {
    const res = await request(app).get(`${URL}/${idA}/diff/${idB}`).set(adminAuth());
    expect(res.status).toBe(200);
    expect(res.body.data).toBeDefined();
    const missing = await request(app).get(`${URL}/${idA}/diff/${uuidv4()}`).set(adminAuth());
    expect(missing.status).toBe(404);
  });

  it('validates the restore request payload and the step-up', async () => {
    const noReason = await request(app)
      .post(`${URL}/${idA}/restore`)
      .set(adminAuth())
      .send({ reason: 'x', ...TOTP });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.code).toBe('VALIDATION');
    const noStepUp = await request(app)
      .post(`${URL}/${idA}/restore`)
      .set(adminAuth())
      .send({ reason: 'long enough reason' });
    expect(noStepUp.status).toBe(400);
    expect(noStepUp.body.error.code).toBe('TOTP_REQUIRED');
  });

  it('answers 404 when restoring an unknown version', async () => {
    const res = await request(app)
      .post(`${URL}/${uuidv4()}/restore`)
      .set(adminAuth())
      .send({ reason: 'long enough reason', ...TOTP });
    expect(res.status).toBe(404);
  });
});
