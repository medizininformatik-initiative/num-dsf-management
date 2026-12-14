/**
 * allowlist-change-notice-urgent.test.ts – urgency classes, the run right after
 * a publish (only URGENT/IMPORTANT sites) and the reminders for URGENT notices
 * (>= 20 h apart, max 3, stop once fetched, reset by a newer version).
 *
 * Versions are stored with crafted inputs; the current version is pinned and
 * the mail send function is mocked. Sites are unique (.example.de); the job
 * also visits sites of other suites, so assertions only look at sites seeded
 * here.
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

import { createSnapshot, setPublishListener } from '../services/bundle-versions.service';
import { sendAllowListChangeNotice } from '../services/notification.service';
import { runAllowListChangeNotices } from '../services/allowlist-change-notice.service';

const send = sendAllowListChangeNotice as jest.Mock;
const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const HUB = {
  u: `hubu-${sfx}.example.de`,
  i: `hubi-${sfx}.example.de`,
  n: `hubn-${sfx}.example.de`,
};
const thumb = (s: string) => crypto.createHash('sha512').update(s).digest('hex');
const H = 3600 * 1000;
const t0 = new Date();
const at = (hours: number) => new Date(t0.getTime() + hours * H);

function member(id: string, name: string, parent: string, roles: string[]): AllowListMember {
  const endpoint = `dsf.${id}`;
  return {
    identifier: id,
    name,
    thumbprints: [thumb(id)],
    endpoints: [{ identifier: endpoint, name: null, address: `https://${endpoint}/fhir` }],
    affiliations: [{ parent, endpoint, roles }],
    removedAffiliations: [],
  };
}

const sites: Record<string, Site> = {};
const snapshotIds: string[] = [];
const names = { [HUB.u]: 'Hub U', [HUB.i]: 'Hub I', [HUB.n]: 'Hub N' };
const peer = (key: string, parent: string, roles: string[]) =>
  member(`${key}-${sfx}.example.de`, `Peer ${key} ${sfx}`, parent, roles);
const HRP = peer('fdpg', HUB.u, ['HRP']);
const HRP2 = peer('fdpg2', HUB.u, ['HRP']);
const DMS = peer('dms', HUB.i, ['DMS']);
const DIC = peer('dic', HUB.n, ['DIC']);
const own: AllowListMember[] = [];
let w1 = 0;
let w2 = 0;
let w3 = 0;

async function publish(members: AllowListMember[]): Promise<number> {
  const input: StoredAllowListInput = { members, removed: [], parentNames: names };
  const snap = await createSnapshot({
    triggeredBy: 'MANUAL',
    triggeredByEmail: 'test@example.de',
    input,
  });
  snapshotIds.push(snap.id);
  return snap.versionNumber;
}

async function addAdmin(site: Site) {
  await db('contacts').insert({
    id: uuidv4(),
    organization_id: site.orgId,
    types: JSON.stringify(['DSF_ADMIN']),
    name: 'N',
    email: `admin@${site.orgId}`,
    email_validated: false,
    language: 'de',
    created_at: new Date(),
    updated_at: new Date(),
  });
}

const setFetched = async (site: Site, version: number) => {
  await db('allowlist_fetches')
    .insert({
      instance_id: site.instanceId,
      version_number: version,
      via: 'DSF',
      fetched_at: new Date(),
    })
    .onConflict('instance_id')
    .merge();
};
const row = (site: Site) =>
  db('allowlist_change_notices').where({ instance_id: site.instanceId }).first();
const calls = (site: Site) =>
  send.mock.calls.filter((c) => c[1].siteName === site.name) as Array<
    [unknown, Record<string, any>]
  >;

beforeAll(async () => {
  const defs: Array<[string, string]> = [
    ['u', HUB.u],
    ['u2', HUB.u],
    ['x', HUB.u],
    ['i', HUB.i],
    ['n', HUB.n],
  ];
  for (const [label, hub] of defs) {
    const site = await seedSite({ label: `cu${label}` });
    sites[label] = site;
    own.push(member(site.orgId, site.name, hub, ['DIC']));
    await addAdmin(site);
  }
  w1 = await publish(own);
  w2 = await publish([...own, HRP, DMS, DIC]);
  w3 = await publish([...own, HRP, HRP2, DMS, DIC]);
  for (const label of ['u', 'u2', 'i', 'n']) await setFetched(sites[label], w1);
  // x never fetched
});

afterAll(async () => {
  setPublishListener(null);
  await db('bundle_versions').whereIn('id', snapshotIds).del();
  await removeSites(Object.values(sites));
});

describe('immediate run (onlyUrgent)', () => {
  it('mails only URGENT and IMPORTANT sites and leaves NORMAL ones unmarked', async () => {
    pinned = w2;
    send.mockClear();
    await runAllowListChangeNotices(t0, { onlyUrgent: true });

    const u = calls(sites.u);
    expect(u).toHaveLength(1);
    expect(u[0][1].urgency).toBe('URGENT');
    expect(u[0][1].affected).toEqual({ hrp: [HRP.name], dms: [] });
    expect(u[0][1].reminder).toBeUndefined();
    expect(calls(sites.u2)).toHaveLength(1);

    const i = calls(sites.i);
    expect(i).toHaveLength(1);
    expect(i[0][1].urgency).toBe('IMPORTANT');
    expect(i[0][1].affected).toEqual({ hrp: [], dms: [DMS.name] });

    expect(calls(sites.n)).toHaveLength(0);
    expect(calls(sites.x)).toHaveLength(0);
    expect(await row(sites.n)).toBeUndefined();
    expect(await row(sites.x)).toBeUndefined();
  });

  it('stores urgency, zero reminders and the mail time', async () => {
    const r = await row(sites.u);
    expect(r.version_number).toBe(w2);
    expect(r.urgency).toBe('URGENT');
    expect(r.reminders_sent).toBe(0);
    expect(r.last_mailed_at).not.toBeNull();
    expect((await row(sites.i)).urgency).toBe('IMPORTANT');
  });

  it('sends no reminders in this mode', async () => {
    const result = await runAllowListChangeNotices(at(30), { onlyUrgent: true });
    expect(result.reminded).toBe(0);
    expect(calls(sites.u)).toHaveLength(1);
  });
});

describe('daily run', () => {
  it('mails the NORMAL and never-fetched sites and not the ones already mailed', async () => {
    send.mockClear();
    await runAllowListChangeNotices(at(1));
    expect(calls(sites.n)).toHaveLength(1);
    expect(calls(sites.n)[0][1].urgency).toBe('NORMAL');
    expect((await row(sites.n)).urgency).toBe('NORMAL');
    expect((await row(sites.n)).last_mailed_at).not.toBeNull();
    // never fetched: no diff, no urgency claim
    expect(calls(sites.x)).toHaveLength(1);
    expect(calls(sites.x)[0][1].urgency).toBe('NORMAL');
    expect(calls(sites.x)[0][1].changes).toBeUndefined();
    expect(calls(sites.u)).toHaveLength(0);
    expect(calls(sites.i)).toHaveLength(0);
  });

  it('sends no reminder before 20 hours', async () => {
    send.mockClear();
    const result = await runAllowListChangeNotices(at(19));
    expect(result.reminded).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends reminder 1 after 20 hours for URGENT sites only', async () => {
    send.mockClear();
    const result = await runAllowListChangeNotices(at(21));
    expect(result.reminded).toBe(2);
    for (const label of ['u', 'u2']) {
      const c = calls(sites[label]);
      expect(c).toHaveLength(1);
      expect(c[0][1].reminder).toBe(1);
      expect(c[0][1].urgency).toBe('URGENT');
      expect(c[0][1].affected.hrp).toEqual([HRP.name]);
      expect((await row(sites[label])).reminders_sent).toBe(1);
    }
    expect(calls(sites.i)).toHaveLength(0);
    const audit = await db('audit_logs').where({
      instance_id: sites.u.instanceId,
      user_email: 'system@allowlist-change-notice',
    });
    expect(audit.map((a) => JSON.parse(JSON.stringify(a.diff_json)).event).sort()).toEqual([
      'ALLOWLIST_CHANGE_NOTICE',
      'ALLOWLIST_CHANGE_NOTICE_REMINDER',
    ]);
  });

  it('does not repeat within 20 hours of the last mail and stops once fetched', async () => {
    send.mockClear();
    expect((await runAllowListChangeNotices(at(22))).reminded).toBe(0);
    await setFetched(sites.u2, w2);
    const result = await runAllowListChangeNotices(at(42));
    expect(result.reminded).toBe(1);
    expect(calls(sites.u)[0][1].reminder).toBe(2);
    expect(calls(sites.u2)).toHaveLength(0);
    expect((await row(sites.u2)).reminders_sent).toBe(1);
  });

  it('sends at most three reminders', async () => {
    send.mockClear();
    expect((await runAllowListChangeNotices(at(63))).reminded).toBe(1);
    expect(calls(sites.u)[0][1].reminder).toBe(3);
    send.mockClear();
    expect((await runAllowListChangeNotices(at(90))).reminded).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect((await row(sites.u)).reminders_sent).toBe(3);
  });
});

describe('newer version', () => {
  it('mails again and resets the reminder counter', async () => {
    pinned = w3;
    send.mockClear();
    await runAllowListChangeNotices(at(100), { onlyUrgent: true });
    const c = calls(sites.u);
    expect(c).toHaveLength(1);
    expect(c[0][1].urgency).toBe('URGENT');
    expect(c[0][1].reminder).toBeUndefined();
    expect(c[0][1].affected.hrp).toEqual([HRP2.name]);
    const r = await row(sites.u);
    expect(r.version_number).toBe(w3);
    expect(r.reminders_sent).toBe(0);
  });
});

describe('publish listener', () => {
  it('a listener that throws never fails the publish', async () => {
    setPublishListener(() => {
      throw new Error('boom');
    });
    await expect(publish([...own, HRP, DMS, DIC])).resolves.toBeGreaterThan(w3);
    setPublishListener(null);
  });

  it('is called with the new version number after the insert', async () => {
    const listener = jest.fn();
    setPublishListener(listener);
    const version = await publish([...own, HRP, DMS, DIC]);
    setPublishListener(null);
    expect(listener).toHaveBeenCalledWith(version);
  });
});
