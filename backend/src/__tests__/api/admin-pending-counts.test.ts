/**
 * admin-pending-counts.test.ts – GET /api/v1/admin/pending-counts: the open
 * four-eyes work of the signed-in admin. A request counts only when the admin can
 * act on it (not requested by them, not about them, not from their own site);
 * approvals also drop what they signed or what their site already approved.
 * The shared test DB holds rows of other suites, so every test takes a per-admin
 * baseline before seeding and asserts the differences.
 * Dependencies: supertest, app, db, helpers/auth, admin-pending-counts.service
 */
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { app } from '../../app';
import { db } from '../../db/connection';
import { getTestToken } from '../helpers/auth';
import { signGrant } from '../../lib/adminGrants';
import {
  getPendingCounts,
  getPendingTasks,
  type PendingCounts,
} from '../../services/admin-pending-counts.service';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const siteA = `pc-a-${sfx}.example.de`;
const siteB = `pc-b-${sfx}.example.de`;
const siteC = `pc-c-${sfx}.example.de`;
const admins = {
  A: { email: `a@${siteA}`, id: uuidv4() },
  B: { email: `b@${siteB}`, id: uuidv4() },
  C: { email: `c@${siteC}`, id: uuidv4() },
  D: { email: `d@${siteA}`, id: uuidv4() },
};
type Who = keyof typeof admins;
const WHO = Object.keys(admins) as Who[];
const owner = { email: `owner@owner-${sfx}.example.de`, id: uuidv4() };
const plain = { email: `plain@plain-${sfx}.example.de`, id: uuidv4() };
const other = `other@other-${sfx}.example.de`;
const URL = '/api/v1/admin/pending-counts';
const REQUEST_KEYS = [
  'promotions',
  'certRequests',
  'totpResets',
  'siteRemovals',
  'bundleRestores',
] as const;

const token = (w: Who) => getTestToken(admins[w].email, admins[w].id);
const counts = (w: Who) => getPendingCounts(admins[w].email);

async function baselines(): Promise<Record<Who, PendingCounts>> {
  const out = {} as Record<Who, PendingCounts>;
  for (const w of WHO) out[w] = await counts(w);
  return out;
}

const created = {
  promotions: [] as string[],
  certs: [] as string[],
  totp: [] as string[],
  removals: [] as string[],
  restores: [] as string[],
  versions: [] as string[],
  instances: [] as string[],
};

async function insertUser(u: { email: string; id: string }, admin: boolean): Promise<void> {
  await db('email_whitelist')
    .insert({ id: uuidv4(), email: u.email, created_by: 'test', created_at: new Date() })
    .onConflict('email')
    .ignore();
  await db('users')
    .insert({
      id: u.id,
      email: u.email,
      totp_enabled: true,
      totp_secret: 'x',
      created_at: new Date(),
    })
    .onConflict('email')
    .ignore();
  if (!admin) return;
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants')
    .insert({
      email: u.email,
      granted_at: grantedAt,
      granted_by_a: 'SYSTEM:test',
      granted_by_b: 'SYSTEM:test',
      signature_hex: signGrant(u.email, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
    })
    .onConflict('email')
    .ignore();
}

async function seedInstance(ownerId: string): Promise<string> {
  const id = uuidv4();
  await db('instances').insert({
    id,
    user_id: ownerId,
    label: `pc-${sfx}`,
    created_at: new Date(),
  });
  created.instances.push(id);
  return id;
}

async function seedApproval(ownerId: string = owner.id): Promise<string> {
  const instanceId = await seedInstance(ownerId);
  const id = uuidv4();
  await db('approval_requests').insert({
    id,
    instance_id: instanceId,
    status: 'PENDING',
    created_at: new Date(),
    submitted_at: new Date(),
  });
  return id;
}

async function sign(requestId: string, w: Who, decision: 'APPROVE' | 'REJECT' = 'APPROVE') {
  await db('approval_signatures').insert({
    id: uuidv4(),
    approval_request_id: requestId,
    admin_email: admins[w].email,
    admin_site: admins[w].email.split('@')[1],
    decision,
    signed_at: new Date(),
  });
}

async function seedPromotion(by: Who, target: string, status = 'PENDING'): Promise<void> {
  const id = uuidv4();
  await db('admin_promotion_requests').insert({
    id,
    target_email: target,
    requested_by: admins[by].email,
    requested_at: new Date(),
    status,
  });
  created.promotions.push(id);
}

async function seedCert(by: Who, target: string, status = 'PENDING'): Promise<void> {
  const id = uuidv4();
  await db('admin_cert_requests').insert({
    id,
    target_email: target,
    fingerprint: uuidv4().replace(/-/g, '').padEnd(128, '0'),
    pem: 'x',
    requested_by: admins[by].email,
    status,
    created_at: new Date(),
  });
  created.certs.push(id);
}

async function seedTotp(by: Who, target: string, status = 'PENDING'): Promise<void> {
  const id = uuidv4();
  await db('totp_reset_requests').insert({
    id,
    target_email: target,
    requested_by: admins[by].email,
    status,
    created_at: new Date(),
  });
  created.totp.push(id);
}

async function seedRemoval(by: Who, ownerId: string = owner.id, status = 'PENDING'): Promise<void> {
  const id = uuidv4();
  await db('instance_removal_requests').insert({
    id,
    instance_id: await seedInstance(ownerId),
    reason: 'test',
    requested_by: admins[by].email,
    requested_at: new Date(),
    status,
  });
  created.removals.push(id);
}

async function seedRestore(by: Who, status = 'PENDING'): Promise<void> {
  const versionId = uuidv4();
  await db('bundle_versions').insert({
    id: versionId,
    triggered_by: 'MANUAL',
    triggered_by_email: 'test',
    content_hash: 'h'.repeat(64),
    signature: 's',
    bundle_json: '{}',
    notes: `pc-${sfx}`,
  });
  created.versions.push(versionId);
  const id = uuidv4();
  await db('bundle_restore_requests').insert({
    id,
    source_version_id: versionId,
    reason: 'test',
    requested_by: admins[by].email,
    requested_at: new Date(),
    status,
  });
  created.restores.push(id);
}

beforeAll(async () => {
  for (const w of WHO) await insertUser(admins[w], true);
  await insertUser(owner, false);
  await insertUser(plain, false);
});

afterEach(async () => {
  await db('admin_promotion_requests').whereIn('id', created.promotions).del();
  await db('admin_cert_requests').whereIn('id', created.certs).del();
  await db('totp_reset_requests').whereIn('id', created.totp).del();
  await db('instance_removal_requests').whereIn('id', created.removals).del();
  await db('bundle_restore_requests').whereIn('id', created.restores).del();
  await db('bundle_versions').whereIn('id', created.versions).del();
  await db('approval_requests').whereIn('instance_id', created.instances).del();
  await db('instances').whereIn('id', created.instances).del();
  for (const k of Object.keys(created) as (keyof typeof created)[]) created[k] = [];
});

afterAll(async () => {
  const emails = [...WHO.map((w) => admins[w].email), owner.email, plain.email];
  await db('admin_grants').whereIn('email', emails).del();
  await db('users').whereIn('email', emails).del();
  await db('email_whitelist').whereIn('email', emails).del();
});

/** Seeds one open item of every source, requested by `by`, about `target`. */
async function seedAll(by: Who, target: string): Promise<void> {
  await seedPromotion(by, target);
  await seedCert(by, target);
  await seedTotp(by, target);
  await seedRemoval(by);
  await seedRestore(by);
  await seedApproval();
}

describe('getPendingCounts', () => {
  it('counts each source for an eligible admin', async () => {
    const base = await baselines();
    await seedAll('A', other);
    const res = await request(app)
      .get(URL)
      .set('Authorization', `Bearer ${token('B')}`)
      .expect(200);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    const now: PendingCounts = res.body.data;
    expect(Object.keys(now).sort()).toEqual([
      'approvals',
      'bundleRestores',
      'certRequests',
      'promotions',
      'siteRemovals',
      'total',
      'totpResets',
    ]);
    expect(now.approvals - base.B.approvals).toBe(1);
    for (const k of REQUEST_KEYS) expect(now[k] - base.B[k]).toBe(1);
    expect(now.total - base.B.total).toBe(6);
  });

  it('excludes what the admin requested', async () => {
    const base = await baselines();
    await seedAll('A', other);
    const now = await counts('A');
    for (const k of REQUEST_KEYS) expect(now[k] - base.A[k]).toBe(0);
  });

  it('excludes what concerns the admin', async () => {
    const base = await baselines();
    await seedPromotion('A', admins.B.email);
    await seedCert('A', admins.B.email);
    await seedTotp('A', admins.B.email);
    await seedRemoval('A', admins.B.id);
    const b = await counts('B');
    const c = await counts('C');
    for (const k of ['promotions', 'certRequests', 'totpResets', 'siteRemovals'] as const) {
      expect(b[k] - base.B[k]).toBe(0);
    }
    expect(c.promotions - base.C.promotions).toBe(1);
    expect(c.certRequests - base.C.certRequests).toBe(1);
    expect(c.totpResets - base.C.totpResets).toBe(1);
    expect(c.siteRemovals - base.C.siteRemovals).toBe(1);
  });

  it('excludes requests of the own site', async () => {
    const base = await baselines();
    await seedAll('A', other);
    const d = await counts('D');
    for (const k of REQUEST_KEYS) expect(d[k] - base.D[k]).toBe(0);
  });

  it('approvals: already signed or same-site-approved requests do not count', async () => {
    const base = await baselines();
    const rid = await seedApproval();
    await sign(rid, 'B');
    expect((await counts('B')).approvals - base.B.approvals).toBe(0);
    expect((await counts('C')).approvals - base.C.approvals).toBe(1);

    const rid2 = await seedApproval();
    await sign(rid2, 'A');
    // D shares site-a with A, who approved rid2: D cannot add a second site there.
    expect((await counts('D')).approvals - base.D.approvals).toBe(1);
    expect((await counts('C')).approvals - base.C.approvals).toBe(2);
  });

  it('approvals: a removed instance does not count', async () => {
    const base = await baselines();
    const rid = await seedApproval();
    const row = await db('approval_requests').where({ id: rid }).first('instance_id');
    await db('instances').where({ id: row.instance_id }).update({ removed_at: new Date() });
    expect((await counts('C')).approvals - base.C.approvals).toBe(0);
  });

  it('approvals: the own instance of the admin does not count', async () => {
    const base = await baselines();
    await seedApproval(admins.B.id);
    expect((await counts('B')).approvals - base.B.approvals).toBe(0);
    expect((await counts('C')).approvals - base.C.approvals).toBe(1);
  });

  it('decided and expired requests do not count', async () => {
    const base = await baselines();
    for (const status of ['APPROVED', 'REJECTED', 'CANCELLED']) {
      await seedPromotion('A', other, status);
      await seedCert('A', other, status);
      await seedTotp('A', other, status);
    }
    await seedRemoval('A', owner.id, 'CONFIRMED');
    await seedRestore('A', 'APPROVED');
    const rid = await seedApproval();
    await db('approval_requests').where({ id: rid }).update({ status: 'APPROVED' });
    const b = await counts('B');
    expect(b.total - base.B.total).toBe(0);
  });

  it('an admin without a site gets zeros', async () => {
    await seedAll('A', other);
    await expect(getPendingCounts('SYSTEM:x')).resolves.toEqual({
      approvals: 0,
      promotions: 0,
      certRequests: 0,
      totpResets: 0,
      siteRemovals: 0,
      bundleRestores: 0,
      total: 0,
    });
  });
});

describe('getPendingTasks', () => {
  it('lists the ids of counted requests; own requests are in neither counts nor ids', async () => {
    const base = await getPendingTasks(admins.B.email);
    await seedPromotion('A', other);
    const promoId = created.promotions[0];
    await seedPromotion('B', other);
    const ownId = created.promotions[1];
    const now = await getPendingTasks(admins.B.email);
    expect(now.counts.promotions - base.counts.promotions).toBe(1);
    expect(now.ids).toContain(promoId);
    expect(now.ids).not.toContain(ownId);
    expect(now.ids).toEqual([...now.ids].sort());
    expect(now.ids.length).toBe(now.counts.total);
  });

  it('covers every source and matches getPendingCounts', async () => {
    await seedAll('A', other);
    const { counts: c, ids } = await getPendingTasks(admins.B.email);
    expect(c).toEqual(await getPendingCounts(admins.B.email));
    for (const id of [
      ...created.promotions,
      ...created.certs,
      ...created.totp,
      ...created.removals,
      ...created.restores,
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('an admin without a site gets no ids', async () => {
    await seedAll('A', other);
    await expect(getPendingTasks('SYSTEM:x')).resolves.toMatchObject({ ids: [] });
  });
});

describe('GET /api/v1/admin/pending-counts access', () => {
  it('403 for a non-admin and for an org-scoped session, 401 without a token', async () => {
    await request(app).get(URL).expect(401);
    await request(app)
      .get(URL)
      .set('Authorization', `Bearer ${getTestToken(plain.email, plain.id)}`)
      .expect(403);
    const priv = Buffer.from(process.env.JWT_PRIVATE_KEY_BASE64!, 'base64').toString();
    const orgToken = jwt.sign(
      { email: admins.B.email, sub: admins.B.id, kind: 'org', inst: uuidv4() },
      priv,
      { algorithm: 'RS256', expiresIn: '15m' },
    );
    await request(app).get(URL).set('Authorization', `Bearer ${orgToken}`).expect(403);
  });
});
