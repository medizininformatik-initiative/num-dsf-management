/**
 * me-notices.routes.test.ts – GET /api/v1/me/notices and POST /:key/dismiss: which instance
 * the site notices are computed for (own, cert-scoped, foreign), admin and audience notices,
 * sorting, 24 h snooze of states vs. permanent dismissal of events, re-show on a new key,
 * idempotent dismiss, 404 for unknown keys and survival of a failing computation.
 * The five computations are mocked; dismissals, ownership and scope use the real DB.
 * Dependencies: supertest, app, db, getTestToken, signGrant, notices computations (mocked), jsonwebtoken
 */
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { app } from '../../app';
import { db } from '../../db/connection';
import { getTestToken } from '../helpers/auth';
import { signGrant } from '../../lib/adminGrants';
import type { Notice } from '../../services/notices/types';
import { allowListOutdatedNotices } from '../../services/notices/allowlistOutdated';
import { certUnapprovedNotices } from '../../services/notices/certUnapproved';
import { noDsfAdminNotices } from '../../services/notices/noDsfAdmin';
import { adminPendingNotices } from '../../services/notices/adminPending';
import { activeAnnouncementNotices } from '../../services/notices/announcementsActive';
import { listNotices } from '../../services/notices/notices.service';

jest.mock('../../services/notices/allowlistOutdated');
jest.mock('../../services/notices/certUnapproved');
jest.mock('../../services/notices/noDsfAdmin');
jest.mock('../../services/notices/adminPending');
jest.mock('../../services/notices/announcementsActive');

const sfx = uuidv4().slice(0, 8);
const owner = { email: `nt-owner-${sfx}@example.de`, id: uuidv4() };
const stranger = { email: `nt-stranger-${sfx}@example.de`, id: uuidv4() };
const admin = { email: `nt-admin-${sfx}@imi-test.example.de`, id: uuidv4() };
const ownInst = uuidv4();
const otherInst = uuidv4();
const URL = '/api/v1/me/notices';
const bearer = (u: { email: string; id: string }) => ({
  Authorization: `Bearer ${getTestToken(u.email, u.id)}`,
});
const scopedBearer = (u: { email: string; id: string }, inst: string) => ({
  Authorization: `Bearer ${jwt.sign(
    { email: u.email, sub: u.id, kind: 'org', inst },
    Buffer.from(process.env.JWT_PRIVATE_KEY_BASE64!, 'base64').toString(),
    { algorithm: 'RS256', expiresIn: '15m' },
  )}`,
});
const enc = encodeURIComponent;

const notice = (over: Partial<Notice> & Pick<Notice, 'key'>): Notice => ({
  kind: 'STATE',
  type: 'NO_DSF_ADMIN',
  severity: 'NORMAL',
  params: {},
  ...over,
});
const outdatedKey = (v: string) => `allowlist-outdated:${ownInst}:${v}`;
let outdatedVersion = 'v1';
let siteNotices: Record<string, Notice[]>;

function wire(): void {
  outdatedVersion = 'v1';
  siteNotices = {
    [ownInst]: [
      notice({ key: outdatedKey('v1'), type: 'ALLOWLIST_OUTDATED', severity: 'URGENT' }),
      notice({ key: 'cert-unapproved:c1', type: 'CERT_UNAPPROVED', severity: 'IMPORTANT' }),
      notice({ key: `no-dsf-admin:org-${sfx}`, severity: 'IMPORTANT' }),
    ],
    [otherInst]: [notice({ key: `no-dsf-admin:other-${sfx}`, severity: 'IMPORTANT' })],
  };
  (allowListOutdatedNotices as jest.Mock).mockImplementation(async (id: string) =>
    id === ownInst
      ? [
          notice({
            key: outdatedKey(outdatedVersion),
            type: 'ALLOWLIST_OUTDATED',
            severity: 'URGENT',
          }),
        ]
      : [],
  );
  (certUnapprovedNotices as jest.Mock).mockImplementation(async (id: string) =>
    (siteNotices[id] ?? []).filter((n) => n.type === 'CERT_UNAPPROVED'),
  );
  (noDsfAdminNotices as jest.Mock).mockImplementation(async (id: string) =>
    (siteNotices[id] ?? []).filter((n) => n.type === 'NO_DSF_ADMIN'),
  );
  (adminPendingNotices as jest.Mock).mockResolvedValue([
    notice({ key: `admin-pending:${sfx}`, type: 'ADMIN_PENDING', severity: 'IMPORTANT' }),
  ]);
  (activeAnnouncementNotices as jest.Mock).mockImplementation(async (aud: string) => [
    notice({
      key: `announcement:${aud}-${sfx}`,
      kind: 'EVENT',
      type: 'ANNOUNCEMENT',
      severity: 'NORMAL',
    }),
  ]);
}

beforeAll(async () => {
  for (const u of [owner, stranger, admin]) {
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
  await db('instances').insert([
    { id: ownInst, user_id: owner.id, label: `nt-own-${sfx}.example.de`, created_at: new Date() },
    {
      id: otherInst,
      user_id: stranger.id,
      label: `nt-oth-${sfx}.example.de`,
      created_at: new Date(),
    },
  ]);
});

beforeEach(async () => {
  wire();
  await db('notice_dismissals').whereIn('user_id', [owner.id, stranger.id, admin.id]).del();
});

afterAll(async () => {
  await db('notice_dismissals').whereIn('user_id', [owner.id, stranger.id, admin.id]).del();
  await db('instances').whereIn('id', [ownInst, otherInst]).del();
  await db('admin_grants').where({ email: admin.email }).del();
  await db('users').whereIn('id', [owner.id, stranger.id, admin.id]).del();
  await db('email_whitelist').whereIn('email', [owner.email, stranger.email, admin.email]).del();
  await db.destroy();
});

const keys = (res: request.Response): string[] => res.body.data.map((n: Notice) => n.key);

describe('GET /api/v1/me/notices', () => {
  it('needs a session', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
  });

  it('shows the three state notices of the open instance, sorted, and the SITES announcement', async () => {
    const res = await request(app).get(`${URL}?instanceId=${ownInst}`).set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(keys(res)).toEqual([
      outdatedKey('v1'),
      'cert-unapproved:c1',
      `no-dsf-admin:org-${sfx}`,
      `announcement:SITES-${sfx}`,
    ]);
  });

  it('gives no site notices without an instance or for a foreign one', async () => {
    const none = await request(app).get(URL).set(bearer(owner));
    expect(keys(none)).toEqual([`announcement:SITES-${sfx}`]);
    const foreign = await request(app).get(`${URL}?instanceId=${otherInst}`).set(bearer(owner));
    expect(keys(foreign)).toEqual([`announcement:SITES-${sfx}`]);
  });

  it('pins a cert-scoped session to its own instance whatever instanceId says', async () => {
    const res = await request(app)
      .get(`${URL}?instanceId=${otherInst}`)
      .set(scopedBearer(owner, ownInst));
    expect(keys(res)).toContain(outdatedKey('v1'));
    expect(keys(res).some((k) => k.includes(`other-${sfx}`))).toBe(false);
  });

  it('gives an admin the pending notice and the ADMINS announcement', async () => {
    const res = await request(app).get(URL).set(bearer(admin));
    expect(keys(res)).toEqual([`admin-pending:${sfx}`, `announcement:ADMINS-${sfx}`]);
  });

  it('still returns the others when one computation throws', async () => {
    (noDsfAdminNotices as jest.Mock).mockRejectedValue(new Error('boom'));
    const res = await request(app).get(`${URL}?instanceId=${ownInst}`).set(bearer(owner));
    expect(res.status).toBe(200);
    expect(keys(res)).toContain(outdatedKey('v1'));
    expect(keys(res)).not.toContain(`no-dsf-admin:org-${sfx}`);
  });
});

describe('POST /api/v1/me/notices/:key/dismiss', () => {
  const dismiss = (key: string, who = owner) =>
    request(app)
      .post(`${URL}/${enc(key)}/dismiss`)
      .set(bearer(who))
      .send({ instanceId: ownInst });

  it('hides a state notice for 24 h, then shows it again', async () => {
    expect((await dismiss(`no-dsf-admin:org-${sfx}`)).status).toBe(200);
    const hidden = await request(app).get(`${URL}?instanceId=${ownInst}`).set(bearer(owner));
    expect(keys(hidden)).not.toContain(`no-dsf-admin:org-${sfx}`);
    const at = (h: number) => new Date(Date.now() + h * 3600_000);
    const u = { id: owner.id, email: owner.email, authMethod: 'otp' as const };
    expect((await listNotices(u, ownInst, at(23))).map((n) => n.key)).not.toContain(
      `no-dsf-admin:org-${sfx}`,
    );
    expect((await listNotices(u, ownInst, at(25))).map((n) => n.key)).toContain(
      `no-dsf-admin:org-${sfx}`,
    );
  });

  it('shows a snoozed state notice at once when its key changes (new version)', async () => {
    expect((await dismiss(outdatedKey('v1'))).status).toBe(200);
    outdatedVersion = 'v2';
    const res = await request(app).get(`${URL}?instanceId=${ownInst}`).set(bearer(owner));
    expect(keys(res)).toContain(outdatedKey('v2'));
  });

  it('answers 200 when dismissing twice, even while snoozed', async () => {
    expect((await dismiss('cert-unapproved:c1')).status).toBe(200);
    const again = await dismiss('cert-unapproved:c1');
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ data: { ok: true } });
  });

  it('keeps a dismissed event hidden after 25 h', async () => {
    expect((await dismiss(`announcement:SITES-${sfx}`)).status).toBe(200);
    const later = new Date(Date.now() + 25 * 3600_000);
    const keysLater = (
      await listNotices(
        { id: owner.id, email: owner.email, authMethod: 'otp' as const },
        ownInst,
        later,
      )
    ).map((n) => n.key);
    expect(keysLater).not.toContain(`announcement:SITES-${sfx}`);
  });

  it('answers 404 NOTICE_NOT_FOUND for an unknown, foreign or overlong key', async () => {
    for (const key of ['nope', `no-dsf-admin:other-${sfx}`, 'x'.repeat(201)]) {
      const res = await dismiss(key);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOTICE_NOT_FOUND');
    }
  });

  it('lets an admin dismiss the pending notice', async () => {
    const res = await request(app)
      .post(`${URL}/${enc(`admin-pending:${sfx}`)}/dismiss`)
      .set(bearer(admin))
      .send({});
    expect(res.status).toBe(200);
    expect(keys(await request(app).get(URL).set(bearer(admin)))).toEqual([
      `announcement:ADMINS-${sfx}`,
    ]);
  });
});
