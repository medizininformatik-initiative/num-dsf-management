/**
 * admin-announcements.routes.test.ts – admin API for operator announcements: access
 * control and step-up, validation (http(s) links only, bodies, window), derived status,
 * visibility in /me/notices per audience, withdraw (idempotent, audited once), PUT keeping
 * the id so an earlier dismissal stays effective, audit diffs without long bodies.
 * Dependencies: supertest, app, db, getTestToken, signGrant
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

const sfx = uuidv4().slice(0, 8);
const admin = { email: `an-admin-${sfx}@imi-test.example.de`, id: uuidv4() };
const site = { email: `an-site-${sfx}@example.de`, id: uuidv4() };
const BASE = '/api/v1/admin/announcements';
const NOTICES = '/api/v1/me/notices';
const bearer = (u: { email: string; id: string }) => ({
  Authorization: `Bearer ${getTestToken(u.email, u.id)}`,
});
const hour = 3600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const created: string[] = [];

const payload = (over: Record<string, unknown> = {}) => ({
  title_de: `Wartung ${sfx}`,
  title_en: `Maintenance ${sfx}`,
  body_de: 'Das Portal ist kurz nicht erreichbar.',
  body_en: 'The portal is briefly unavailable.',
  link_url: null,
  severity: 'NORMAL',
  audience: 'ALL',
  starts_at: iso(-hour),
  ends_at: null,
  totpCode: '123456',
  ...over,
});

async function create(over: Record<string, unknown> = {}) {
  const res = await request(app).post(BASE).set(bearer(admin)).send(payload(over));
  if (res.body?.data?.id) created.push(res.body.data.id);
  return res;
}
const noticeKeys = async (u: { email: string; id: string }): Promise<string[]> =>
  (await request(app).get(NOTICES).set(bearer(u))).body.data.map((n: { key: string }) => n.key);

beforeAll(async () => {
  for (const u of [admin, site]) {
    await db('email_whitelist').insert({ id: uuidv4(), email: u.email, created_at: new Date() });
    await db('users').insert({ id: u.id, email: u.email, totp_enabled: true, totp_secret: 'x' });
  }
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email: admin.email,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(admin.email, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
});

afterAll(async () => {
  await db('notice_dismissals').whereIn('user_id', [admin.id, site.id]).del();
  await db('announcements').whereIn('id', created).del();
  await db('audit_logs').whereIn('resource_id', created).del();
  await db('admin_grants').where({ email: admin.email }).del();
  await db('users').whereIn('id', [admin.id, site.id]).del();
  await db('email_whitelist').whereIn('email', [admin.email, site.email]).del();
  await db.destroy();
});

describe('access and validation', () => {
  it('refuses unauthenticated (401) and non-admin (403) callers', async () => {
    expect((await request(app).get(BASE)).status).toBe(401);
    expect((await request(app).get(BASE).set(bearer(site))).status).toBe(403);
    const post = await request(app).post(BASE).set(bearer(site)).send(payload());
    expect(post.status).toBe(403);
  });

  it('requires the step-up for every write', async () => {
    const res = await request(app)
      .post(BASE)
      .set(bearer(admin))
      .send(payload({ totpCode: undefined }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('TOTP_REQUIRED');
    const id = (await create()).body.data.id;
    const put = await request(app)
      .put(`${BASE}/${id}`)
      .set(bearer(admin))
      .send(payload({ totpCode: undefined }));
    expect(put.status).toBe(400);
    const wd = await request(app).post(`${BASE}/${id}/withdraw`).set(bearer(admin)).send({});
    expect(wd.status).toBe(400);
  });

  it.each([
    ['javascript link', { link_url: 'javascript:alert(1)' }],
    ['data link', { link_url: 'data:text/html,x' }],
    ['relative link', { link_url: '/app/admin' }],
    ['empty title', { title_de: '' }],
    ['title too long', { title_en: 'x'.repeat(201) }],
    ['body too long', { body_de: 'x'.repeat(1001) }],
    ['missing body', { body_en: undefined }],
    ['bad severity', { severity: 'LOW' }],
    ['bad audience', { audience: 'EVERYONE' }],
    ['end before start', { ends_at: iso(-2 * hour) }],
    ['non-ISO start', { starts_at: 'tomorrow' }],
  ])('rejects %s with 400 VALIDATION', async (_n, over) => {
    const res = await request(app).post(BASE).set(bearer(admin)).send(payload(over));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION');
  });

  it('accepts an https link', async () => {
    const res = await create({ link_url: 'https://example.de/info' });
    expect(res.status).toBe(201);
    expect(res.body.data.link_url).toBe('https://example.de/info');
  });
});

describe('status, visibility, withdraw, update', () => {
  it('derives the status from the clock', async () => {
    const active = (await create()).body.data;
    const scheduled = (await create({ starts_at: iso(hour) })).body.data;
    const expired = (await create({ starts_at: iso(-2 * hour), ends_at: iso(-hour) })).body.data;
    const withdrawn = (await create()).body.data;
    await request(app).post(`${BASE}/${withdrawn.id}/withdraw`).set(bearer(admin)).send(payload());
    const list = (await request(app).get(BASE).set(bearer(admin))).body.data as {
      id: string;
      status: string;
    }[];
    const st = (id: string) => list.find((a) => a.id === id)?.status;
    expect(st(active.id)).toBe('ACTIVE');
    expect(st(scheduled.id)).toBe('SCHEDULED');
    expect(st(expired.id)).toBe('EXPIRED');
    expect(st(withdrawn.id)).toBe('WITHDRAWN');
    // newest first
    expect(list.findIndex((a) => a.id === withdrawn.id)).toBeLessThan(
      list.findIndex((a) => a.id === active.id),
    );
  });

  it('shows an announcement to its audience only and hides it after withdraw', async () => {
    const forSites = (await create({ audience: 'SITES' })).body.data.id;
    const forAdmins = (await create({ audience: 'ADMINS' })).body.data.id;
    const forAll = (await create({ audience: 'ALL' })).body.data.id;
    const siteKeys = await noticeKeys(site);
    expect(siteKeys).toEqual(
      expect.arrayContaining([`announcement:${forSites}`, `announcement:${forAll}`]),
    );
    expect(siteKeys).not.toContain(`announcement:${forAdmins}`);
    const adminKeys = await noticeKeys(admin);
    expect(adminKeys).toEqual(
      expect.arrayContaining([`announcement:${forAdmins}`, `announcement:${forAll}`]),
    );
    expect(adminKeys).not.toContain(`announcement:${forSites}`);

    const wd = await request(app)
      .post(`${BASE}/${forAll}/withdraw`)
      .set(bearer(admin))
      .send({ totpCode: '123456' });
    expect(wd.status).toBe(200);
    expect(wd.body.data.status).toBe('WITHDRAWN');
    expect(await noticeKeys(site)).not.toContain(`announcement:${forAll}`);
  });

  it('withdraw is idempotent (one audit entry) and 404 for unknown ids', async () => {
    const id = (await create()).body.data.id;
    for (let i = 0; i < 2; i++) {
      const r = await request(app)
        .post(`${BASE}/${id}/withdraw`)
        .set(bearer(admin))
        .send({ totpCode: '123456' });
      expect(r.status).toBe(200);
    }
    const n = await db('audit_logs')
      .where({ resource_type: 'ANNOUNCEMENT', resource_id: id, operation: 'WITHDRAW' })
      .count({ c: '*' })
      .first();
    expect(Number(n?.c)).toBe(1);
    const unknown = await request(app)
      .post(`${BASE}/${uuidv4()}/withdraw`)
      .set(bearer(admin))
      .send({ totpCode: '123456' });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('ANNOUNCEMENT_NOT_FOUND');
  });

  it('PUT keeps the id so a prior dismissal stays effective; 409 when withdrawn, 404 unknown', async () => {
    const id = (await create({ audience: 'SITES' })).body.data.id;
    const key = `announcement:${id}`;
    expect(await noticeKeys(site)).toContain(key);
    const dismiss = await request(app)
      .post(`${NOTICES}/${encodeURIComponent(key)}/dismiss`)
      .set(bearer(site))
      .send({});
    expect(dismiss.status).toBe(200);
    expect(await noticeKeys(site)).not.toContain(key);

    const put = await request(app)
      .put(`${BASE}/${id}`)
      .set(bearer(admin))
      .send(payload({ audience: 'SITES', title_de: `Korrigiert ${sfx}` }));
    expect(put.status).toBe(200);
    expect(put.body.data.id).toBe(id);
    expect(put.body.data.title_de).toBe(`Korrigiert ${sfx}`);
    expect(await noticeKeys(site)).not.toContain(key);

    await request(app).post(`${BASE}/${id}/withdraw`).set(bearer(admin)).send(payload());
    const again = await request(app).put(`${BASE}/${id}`).set(bearer(admin)).send(payload());
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ANNOUNCEMENT_WITHDRAWN');
    const unknown = await request(app)
      .put(`${BASE}/${uuidv4()}`)
      .set(bearer(admin))
      .send(payload());
    expect(unknown.status).toBe(404);
  });

  it('audits create/update with the changed fields, bodies over 200 chars only as length', async () => {
    const longBody = 'y'.repeat(500);
    const id = (await create({ body_de: longBody })).body.data.id;
    const rows = await db('audit_logs').where({ resource_type: 'ANNOUNCEMENT', resource_id: id });
    expect(rows).toHaveLength(1);
    expect(rows[0].operation).toBe('CREATE');
    expect(rows[0].user_email).toBe(admin.email);
    const diff =
      typeof rows[0].diff_json === 'string' ? JSON.parse(rows[0].diff_json) : rows[0].diff_json;
    expect(diff.body_de).toEqual({ length: 500 });
    expect(JSON.stringify(diff)).not.toContain(longBody);

    const base = (await request(app).get(BASE).set(bearer(admin))).body.data.find(
      (a: { id: string }) => a.id === id,
    );
    await request(app)
      .put(`${BASE}/${id}`)
      .set(bearer(admin))
      .send(payload({ body_de: longBody, starts_at: base.starts_at, severity: 'URGENT' }));
    const upd = await db('audit_logs')
      .where({ resource_type: 'ANNOUNCEMENT', resource_id: id, operation: 'UPDATE' })
      .first();
    const udiff = typeof upd.diff_json === 'string' ? JSON.parse(upd.diff_json) : upd.diff_json;
    expect(udiff).toEqual({ severity: 'URGENT' });
  });
});
