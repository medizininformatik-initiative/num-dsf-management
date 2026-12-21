/**
 * admin-allow-list-fetches.routes.test.ts – GET /api/v1/admin/allow-list-fetches:
 * every active site with its status (NEVER / OUTDATED / CURRENT), ordering,
 * exclusion of inactive and removed sites, and the 401/403 paths.
 * Dependencies: supertest, app, db, bundle-versions.service, helpers/auth,
 *               helpers/allowListSites, lib/adminGrants
 */
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { app } from '../../app';
import { db } from '../../db/connection';
import { createSnapshot } from '../../services/bundle-versions.service';
import { getTestToken } from '../helpers/auth';
import { signGrant } from '../../lib/adminGrants';
import { removeSites, seedSite, type Site } from '../helpers/allowListSites';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const adminEmail = `fetches-admin-${sfx}@imi-test.example.de`;
const adminId = uuidv4();
const URL = '/api/v1/admin/allow-list-fetches';
let never: Site;
let outdated: Site;
let current: Site;
let inactive: Site;
let removed: Site;
let nullUrgency: Site;
let currentVersion = 0;

const adminAuth = () => ({ Authorization: `Bearer ${getTestToken(adminEmail, adminId)}` });

interface Row {
  organizationId: string;
  status: string;
  lastVersion: number | null;
  via: string | null;
  fetchedAt: string | null;
  lastMail: { version: number; urgency: string; mailedAt: string; remindersSent: number } | null;
  hasContacts: boolean;
}

const mailedAt = new Date('2026-12-16T05:30:00Z');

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
  [never, outdated, current, inactive, removed, nullUrgency] = await Promise.all([
    seedSite({ label: 'fetch-never', approval: null }),
    seedSite({ label: 'fetch-old', approval: null }),
    seedSite({ label: 'fetch-cur', approval: null }),
    seedSite({ label: 'fetch-off', approval: null, active: false }),
    seedSite({ label: 'fetch-gone', approval: null }),
    seedSite({ label: 'fetch-nourg', approval: null }),
  ]);
  await db('allowlist_change_notices').insert([
    {
      instance_id: current.instanceId,
      version_number: 130,
      notified_at: mailedAt,
      urgency: 'URGENT',
      reminders_sent: 1,
      last_mailed_at: mailedAt,
    },
    {
      instance_id: outdated.instanceId,
      version_number: 131,
      notified_at: mailedAt,
      urgency: 'NORMAL',
      reminders_sent: 0,
      last_mailed_at: null,
    },
    {
      instance_id: nullUrgency.instanceId,
      version_number: 129,
      notified_at: mailedAt,
      urgency: 'NORMAL',
      reminders_sent: 0,
      last_mailed_at: mailedAt,
    },
  ]);
  await db('contacts').insert({
    id: uuidv4(),
    organization_id: current.orgId,
    types: JSON.stringify(['DSF_ADMIN']),
    email: `contact@${current.orgId}`,
  });
  const snap = await createSnapshot({
    triggeredBy: 'MANUAL',
    triggeredByEmail: adminEmail,
    notes: `fetches ${sfx}`,
  });
  currentVersion = snap.versionNumber;
  const fetchedAt = new Date('2026-01-02T03:04:05Z');
  await db('allowlist_fetches').insert([
    {
      instance_id: outdated.instanceId,
      version_number: currentVersion - 1,
      via: 'PORTAL',
      fetched_at: fetchedAt,
    },
    {
      instance_id: current.instanceId,
      version_number: currentVersion,
      via: 'DSF',
      fetched_at: fetchedAt,
    },
    {
      instance_id: inactive.instanceId,
      version_number: currentVersion,
      via: 'DSF',
      fetched_at: fetchedAt,
    },
  ]);
  await db('instances').where({ id: removed.instanceId }).update({ removed_at: new Date() });
});

afterAll(async () => {
  const sites = [never, outdated, current, inactive, removed, nullUrgency];
  await db('contacts')
    .whereIn(
      'organization_id',
      sites.map((s) => s.orgId),
    )
    .del();
  await db('allowlist_change_notices')
    .whereIn(
      'instance_id',
      sites.map((s) => s.instanceId),
    )
    .del();
  await db('allowlist_fetches')
    .whereIn(
      'instance_id',
      sites.map((s) => s.instanceId),
    )
    .del();
  await db('bundle_versions').where({ triggered_by_email: adminEmail }).del();
  await db('audit_logs').where({ user_email: adminEmail }).del();
  await db('admin_grants').where({ email: adminEmail }).del();
  await db('users').where({ id: adminId }).del();
  await db('email_whitelist').where({ email: adminEmail }).del();
  await removeSites(sites);
});

describe('GET /api/v1/admin/allow-list-fetches', () => {
  it('refuses unauthenticated callers (401) and non-admins (403)', async () => {
    expect((await request(app).get(URL)).status).toBe(401);
    const auth = { Authorization: `Bearer ${getTestToken(never.email, never.userId)}` };
    expect((await request(app).get(URL).set(auth)).status).toBe(403);
  });

  it('lists active sites with NEVER, OUTDATED and CURRENT status', async () => {
    const res = await request(app).get(URL).set(adminAuth());
    expect(res.status).toBe(200);
    expect(res.body.data.currentVersion).toBe(currentVersion);
    const rows = res.body.data.sites as Row[];
    const byId = new Map(rows.map((r) => [r.organizationId, r]));
    expect(byId.get(never.orgId)).toMatchObject({
      status: 'NEVER',
      lastVersion: null,
      via: null,
      fetchedAt: null,
    });
    expect(byId.get(outdated.orgId)).toMatchObject({
      status: 'OUTDATED',
      lastVersion: currentVersion - 1,
      via: 'PORTAL',
      fetchedAt: '2026-01-02T03:04:05.000Z',
    });
    expect(byId.get(current.orgId)).toMatchObject({
      status: 'CURRENT',
      lastVersion: currentVersion,
      via: 'DSF',
    });
    expect(byId.has(inactive.orgId)).toBe(false);
    expect(byId.has(removed.orgId)).toBe(false);
  });

  it('sorts NEVER first, then OUTDATED, then CURRENT', async () => {
    const res = await request(app).get(URL).set(adminAuth());
    const mine = [never.orgId, outdated.orgId, current.orgId];
    const order = (res.body.data.sites as Row[])
      .map((r) => r.organizationId)
      .filter((id) => mine.includes(id));
    expect(order).toEqual(mine);
  });

  it('returns the last change-notice mail and whether the site has contacts', async () => {
    const res = await request(app).get(URL).set(adminAuth());
    const byId = new Map((res.body.data.sites as Row[]).map((r) => [r.organizationId, r]));
    expect(byId.get(current.orgId)).toMatchObject({
      lastMail: {
        version: 130,
        urgency: 'URGENT',
        mailedAt: mailedAt.toISOString(),
        remindersSent: 1,
      },
      hasContacts: true,
    });
    // looked at, nothing mailed (last_mailed_at NULL) -> no mail shown
    expect(byId.get(outdated.orgId)).toMatchObject({ lastMail: null, hasContacts: false });
    // no notice row at all
    expect(byId.get(never.orgId)).toMatchObject({ lastMail: null, hasContacts: false });
    // a mailed NORMAL notice (the column is NOT NULL; the service also maps NULL to NORMAL)
    expect(byId.get(nullUrgency.orgId)?.lastMail).toMatchObject({
      version: 129,
      urgency: 'NORMAL',
    });
  });
});
