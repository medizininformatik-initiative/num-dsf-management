/**
 * allowlist-change-notice.test.ts – the daily allow-list change notice mails a
 * site once per version when its own receiver view changed since the version it
 * last has, and records the handled version in allowlist_change_notices.
 *
 * Versions are stored with crafted network inputs (createSnapshot with `input`),
 * the current version is pinned so versions other suites publish meanwhile do
 * not interfere, and the mail send function is mocked. Sites are unique
 * (.example.de); the job also visits sites of other suites, so assertions only
 * look at the sites seeded here.
 * Dependencies: db/connection, helpers/allowListSites, bundle-versions.service,
 *               allowlist-change-notice.service, notification.service (mocked)
 */
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';
import type { AllowListMember } from '../lib/allowListBundle';
import type { StoredAllowListInput } from '../lib/allowListInput';

let pinned: number | null = null;
jest.mock('../services/bundle-versions.service', () => ({
  ...jest.requireActual('../services/bundle-versions.service'),
  currentVersionNumber: jest.fn(async () => pinned),
}));
jest.mock('../services/notification.service', () => ({
  ...jest.requireActual('../services/notification.service'),
  sendAllowListChangeNotice: jest.fn().mockResolvedValue(undefined),
}));

import { createSnapshot } from '../services/bundle-versions.service';
import { sendAllowListChangeNotice } from '../services/notification.service';
import { runAllowListChangeNotices } from '../services/allowlist-change-notice.service';

const send = sendAllowListChangeNotice as jest.Mock;

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const H1 = `hub1-${sfx}.example.de`;
const H2 = `hub2-${sfx}.example.de`;
const thumb = (s: string) => crypto.createHash('sha512').update(s).digest('hex');

function member(id: string, name: string, endpoint: string, parent: string): AllowListMember {
  return {
    identifier: id,
    name,
    thumbprints: [thumb(id)],
    endpoints: [{ identifier: endpoint, name: null, address: `https://${endpoint}/fhir` }],
    affiliations: [{ parent, endpoint, roles: ['DIC'] }],
    removedAffiliations: [],
  };
}

const sites: Record<string, Site> = {};
const snapshotIds: string[] = [];
let v1 = 0;
let v2 = 0;
let v3 = 0;
const P1 = { id: `p1-${sfx}.example.de`, name: `Peer One ${sfx}` };
const P2 = { id: `p2-${sfx}.example.de`, name: `Peer Two ${sfx}` };
const Q = { id: `q-${sfx}.example.de`, name: `Outsider ${sfx}` };

async function addContact(site: Site, email: string, language: string, types: string[]) {
  await db('contacts').insert({
    id: uuidv4(),
    organization_id: site.orgId,
    types: JSON.stringify(types),
    name: 'N',
    email,
    email_validated: false,
    language,
    created_at: new Date(),
    updated_at: new Date(),
  });
}

const setFetched = (site: Site, version: number) =>
  db('allowlist_fetches').insert({
    instance_id: site.instanceId,
    version_number: version,
    via: 'DSF',
    fetched_at: new Date(),
  });

const notified = async (site: Site) =>
  (await db('allowlist_change_notices').where({ instance_id: site.instanceId }).first())
    ?.version_number as number | undefined;

const callsFor = (site: Site) =>
  send.mock.calls.filter((c) => c[1].siteName === site.name) as Array<
    [{ email: string; language: string }, Record<string, unknown>]
  >;

async function publish(input: StoredAllowListInput): Promise<number> {
  const snap = await createSnapshot({
    triggeredBy: 'MANUAL',
    triggeredByEmail: 'test@example.de',
    input,
  });
  snapshotIds.push(snap.id);
  return snap.versionNumber;
}

beforeAll(async () => {
  for (const label of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    sites[label] = await seedSite({ label: `cn${label}` });
  }
  const own = Object.values(sites).map((s) => member(s.orgId, s.name, s.endpointIds[0], H1));
  const p1 = member(P1.id, P1.name, `dsf.${P1.id}`, H1);
  const p2 = member(P2.id, P2.name, `dsf.${P2.id}`, H1);
  const q = member(Q.id, Q.name, `dsf.${Q.id}`, H2);
  const names = { [H1]: 'Hub 1', [H2]: 'Hub 2' };
  v1 = await publish({ members: [...own, p1], removed: [], parentNames: names });
  v2 = await publish({ members: [...own, p1, p2], removed: [], parentNames: names });
  v3 = await publish({ members: [...own, p1, p2, q], removed: [], parentNames: names });

  await addContact(sites.a, `a-medic@${sites.a.orgId}`, 'en', ['MEDIC']);
  await addContact(sites.b, `b@${sites.b.orgId}`, 'de', ['DSF_ADMIN']);
  await addContact(sites.c, `c@${sites.c.orgId}`, 'de', ['DSF_ADMIN']);
  await addContact(sites.d, `d@${sites.d.orgId}`, 'de', ['DSF_ADMIN']);
  await addContact(sites.e, `e-admin-de@${sites.e.orgId}`, 'de', ['DSF_ADMIN', 'MEDIC']);
  await addContact(sites.e, `e-admin-en@${sites.e.orgId}`, 'en', ['DSF_ADMIN']);
  await addContact(sites.e, `e-medic@${sites.e.orgId}`, 'de', ['MEDIC']);
  await addContact(sites.f, `f-de@${sites.f.orgId}`, 'de', ['MEDIC']);
  await addContact(sites.f, `f-en@${sites.f.orgId}`, 'en', ['SECURITY']);
  await addContact(sites.f, `f-xx@${sites.f.orgId}`, 'xx', ['SECURITY']);
  await addContact(sites.g, `g@${sites.g.orgId}`, 'de', ['DSF_ADMIN']);

  await setFetched(sites.a, v1);
  await setFetched(sites.b, v2);
  await setFetched(sites.c, v1);
  // d never fetched
  await setFetched(sites.e, v1);
  await setFetched(sites.f, v1);
  await setFetched(sites.g, 0); // a version that does not exist
});

afterAll(async () => {
  await db('bundle_versions').whereIn('id', snapshotIds).del();
  await removeSites(Object.values(sites));
});

describe('runAllowListChangeNotices', () => {
  it('does nothing without a current version', async () => {
    pinned = null;
    send.mockClear();
    expect(await runAllowListChangeNotices()).toEqual({
      checked: 0,
      mailed: 0,
      skipped: 0,
      reminded: 0,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('mails a site whose view changed because a peer joined its network', async () => {
    pinned = v2;
    send.mockClear();
    const result = await runAllowListChangeNotices();
    expect(result.mailed).toBeGreaterThanOrEqual(5);

    const calls = callsFor(sites.a);
    expect(calls).toHaveLength(1);
    const ctx = calls[0][1] as {
      versionNumber: number;
      endpoints: Array<{ identifier: string; address: string | null }>;
      changes?: { added: string[]; removed: string[]; changed: string[] };
    };
    expect(ctx.versionNumber).toBe(v2);
    expect(ctx.endpoints.map((e) => e.identifier)).toEqual(sites.a.endpointIds);
    expect(ctx.endpoints.every((e) => typeof e.address === 'string')).toBe(true);
    expect(ctx.changes).toEqual({ added: [P2.name], removed: [], changed: [] });
    expect(await notified(sites.a)).toBe(v2);
  });

  it('does not mail a site that already fetched the current version', async () => {
    expect(callsFor(sites.b)).toHaveLength(0);
    expect(await notified(sites.b)).toBeUndefined();
  });

  it('mails a never-fetched, never-notified site without change details', async () => {
    const calls = callsFor(sites.d);
    expect(calls).toHaveLength(1);
    expect(calls[0][1].changes).toBeUndefined();
    expect(await notified(sites.d)).toBe(v2);
  });

  it('mails without details when the version the site holds cannot be rendered', async () => {
    const calls = callsFor(sites.g);
    expect(calls).toHaveLength(1);
    expect(calls[0][1].changes).toBeUndefined();
    expect(await notified(sites.g)).toBe(v2);
  });

  it('does not mail a second time for the same version', async () => {
    const before = send.mock.calls.length;
    await runAllowListChangeNotices();
    expect(send.mock.calls.length).toBe(before);
    expect(callsFor(sites.a)).toHaveLength(1);
  });

  it('prefers DSF_ADMIN contacts and mails each in their language', async () => {
    const calls = callsFor(sites.e);
    expect(calls.map((c) => [c[0].email, c[0].language]).sort()).toEqual([
      [`e-admin-de@${sites.e.orgId}`, 'de'],
      [`e-admin-en@${sites.e.orgId}`, 'en'],
    ]);
  });

  it('falls back to all contacts when no DSF_ADMIN exists', async () => {
    const calls = callsFor(sites.f);
    expect(calls.map((c) => [c[0].email, c[0].language]).sort()).toEqual([
      [`f-de@${sites.f.orgId}`, 'de'],
      [`f-en@${sites.f.orgId}`, 'en'],
      [`f-xx@${sites.f.orgId}`, 'de'], // unknown language falls back to German
    ]);
  });

  it('passes the version the site last fetched', async () => {
    const calls = callsFor(sites.f);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c[1].fetchedVersion === v1)).toBe(true);
  });

  it('writes one audit entry per mailed site', async () => {
    const rows = await db('audit_logs').where({
      instance_id: sites.a.instanceId,
      user_email: 'system@allowlist-change-notice',
    });
    expect(rows).toHaveLength(1);
  });

  it('records the version without mailing when the site view did not change', async () => {
    // v3 only adds a peer of another network; site c holds v1 and was told about v2.
    pinned = v3;
    send.mockClear();
    await runAllowListChangeNotices();
    expect(callsFor(sites.c)).toHaveLength(0);
    expect(callsFor(sites.a)).toHaveLength(0);
    expect(await notified(sites.c)).toBe(v3);
    expect(await notified(sites.a)).toBe(v3);
  });
});
