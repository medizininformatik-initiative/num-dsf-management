/**
 * approval-submitter.routes.test.ts – The submit routes record whether the session is an admin
 * session: an organization-scoped session never is, also when its account holds an admin grant.
 * The pending list returns submitter and flag.
 * Dependencies: supertest, app, db, jsonwebtoken, helpers/admins, helpers/allowListSites,
 *               helpers/auth
 */
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { app } from '../../app';
import { db } from '../../db/connection';
import { getTestToken } from '../helpers/auth';
import { removeAdmins, seedAdmins, type TestAdmin } from '../helpers/admins';
import { removeSites, seedSite, type Site } from '../helpers/allowListSites';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const sites: Site[] = [];
let admin: TestAdmin;

beforeAll(async () => {
  ({ admin } = await seedAdmins({ admin: `submitter-${sfx}@uni-a.example.de` }));
});

afterAll(async () => {
  await db('audit_logs')
    .whereIn(
      'instance_id',
      sites.map((s) => s.instanceId),
    )
    .del();
  await removeSites(sites);
  await removeAdmins([admin]);
});

/** A site owned by the admin account, as imported sites are. */
async function ownedSite(label: string): Promise<Site> {
  const site = await seedSite({ label, approval: null });
  sites.push(site);
  await db('instances').where({ id: site.instanceId }).update({ user_id: admin.id });
  return site;
}

const adminToken = () => getTestToken(admin.email, admin.id);

const scopedToken = (site: Site) =>
  jwt.sign(
    { sub: admin.id, email: admin.email, kind: 'org', inst: site.instanceId },
    Buffer.from(process.env.JWT_PRIVATE_KEY_BASE64!, 'base64').toString(),
    { algorithm: 'RS256', expiresIn: '15m' },
  );

const post = (site: Site, path: string, token: string) =>
  request(app)
    .post(`/api/v1/instances/${site.instanceId}/${path}`)
    .set('Authorization', `Bearer ${token}`);

const flagOf = async (site: Site) =>
  (await db('approval_requests').where({ instance_id: site.instanceId }).first())
    .submitted_by_admin as number;

describe.each(['approval/submit', 'organization/request-removal'])('POST %s', (path) => {
  it('records an organization-scoped session as not admin', async () => {
    const site = await ownedSite('submitter-scoped');
    await post(site, path, scopedToken(site)).expect(200);
    expect(await flagOf(site)).toBe(0);
  });

  it('records an admin session as admin', async () => {
    const site = await ownedSite('submitter-admin');
    await post(site, path, adminToken()).expect(200);
    expect(await flagOf(site)).toBe(1);
  });
});

it('returns submitter and flag in the pending list', async () => {
  const site = await ownedSite('submitter-list');
  await post(site, 'approval/submit', adminToken()).expect(200);
  const res = await request(app)
    .get('/api/v1/admin/approval/pending')
    .set('Authorization', `Bearer ${adminToken()}`)
    .expect(200);
  const mine = (res.body.data as Array<Record<string, unknown>>).find(
    (r) => r.instance_id === site.instanceId,
  );
  expect(mine).toMatchObject({ submitted_by: admin.email, submitted_by_admin: true });
});
