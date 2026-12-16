/**
 * allowlistOutdated.test.ts – outdated allow list notice: never fetched, HRP
 * change (URGENT with partner name), up to date, cache.
 * Dependencies: db/connection, helpers/allowListSites, bundle-versions.service,
 *               allowlist-freshness.service, services/notices/allowlistOutdated
 */
import crypto from 'crypto';
import { db } from '../../db/connection';
import { removeSites, seedSite, type Site } from '../helpers/allowListSites';
import type { AllowListMember } from '../../lib/allowListBundle';
import type { StoredAllowListInput } from '../../lib/allowListInput';
import { createSnapshot } from '../../services/bundle-versions.service';
import { recordAllowListFetch } from '../../services/allowlist-freshness.service';
import * as changeDetect from '../../services/allowlist-change-detect';
import {
  __cacheSizeForTests,
  __resetCacheForTests,
  allowListOutdatedNotices,
} from '../../services/notices/allowlistOutdated';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const HUB = `hubn-${sfx}.example.de`;
const hrpId = `hrpn-${sfx}.example.de`;
const thumb = (s: string) => crypto.createHash('sha512').update(s).digest('hex');

function member(id: string, name: string, roles: string[], tp = id): AllowListMember {
  const endpoint = `dsf.${id}`;
  return {
    identifier: id,
    name,
    thumbprints: [thumb(tp)],
    endpoints: [{ identifier: endpoint, name: null, address: `https://${endpoint}/fhir` }],
    affiliations: [{ parent: HUB, endpoint, roles }],
    removedAffiliations: [],
  };
}

let site: Site;
const snapshotIds: string[] = [];
let v1 = 0;
let v2 = 0;

async function publish(members: AllowListMember[]): Promise<number> {
  const input: StoredAllowListInput = { members, removed: [], parentNames: { [HUB]: 'Hub' } };
  const snap = await createSnapshot({
    triggeredBy: 'MANUAL',
    triggeredByEmail: 'test@example.de',
    input,
  });
  snapshotIds.push(snap.id);
  return snap.versionNumber;
}

beforeAll(async () => {
  site = await seedSite({ label: 'outd' });
  const own = member(site.orgId, site.name, ['DIC']);
  v1 = await publish([own, member(hrpId, `HRP ${sfx}`, ['HRP'], 'one')]);
  v2 = await publish([own, member(hrpId, `HRP ${sfx}`, ['HRP'], 'two')]);
});
afterAll(async () => {
  await db('allowlist_fetches').where({ instance_id: site.instanceId }).del();
  await db('bundle_versions').whereIn('id', snapshotIds).del();
  await removeSites([site]);
});
beforeEach(() => __resetCacheForTests());

describe('allowListOutdatedNotices', () => {
  it('is IMPORTANT without partner names when the site never fetched', async () => {
    const r = await allowListOutdatedNotices(site.instanceId);
    expect(r).toHaveLength(1);
    expect(r[0].key).toBe(`allowlist-outdated:${site.instanceId}:${v2}`);
    expect(r[0]).toMatchObject({
      kind: 'STATE',
      type: 'ALLOWLIST_OUTDATED',
      severity: 'IMPORTANT',
    });
    expect(r[0].params).toMatchObject({ current: v2, hrp: [], dms: [], more: 0 });
    expect(r[0].params.fetched).toBeUndefined();
  });

  it('is URGENT and names the HRP partner when its thumbprint changed', async () => {
    await recordAllowListFetch(site.instanceId, v1, 'DSF');
    const r = await allowListOutdatedNotices(site.instanceId);
    expect(r).toHaveLength(1);
    expect(r[0].severity).toBe('URGENT');
    expect(r[0].params.fetched).toBe(v1);
    expect(r[0].params.hrp).toEqual([`HRP ${sfx}`]);
  });

  it('serves a repeated call from the cache', async () => {
    const first = await allowListOutdatedNotices(site.instanceId);
    const second = await allowListOutdatedNotices(site.instanceId);
    expect(second).toBe(first);
  });

  it('returns nothing once the current version was fetched', async () => {
    await recordAllowListFetch(site.instanceId, v2, 'DSF');
    expect(await allowListOutdatedNotices(site.instanceId)).toEqual([]);
  });

  describe('with own fixtures', () => {
    let other: Site;
    const otherSnaps: string[] = [];
    let w1 = 0;
    let w2 = 0;

    beforeAll(async () => {
      other = await seedSite({ label: 'outd2' });
      const own = member(other.orgId, other.name, ['DIC']);
      const pub = async (members: AllowListMember[]): Promise<number> => {
        const input: StoredAllowListInput = { members, removed: [], parentNames: { [HUB]: 'Hub' } };
        const snap = await createSnapshot({
          triggeredBy: 'MANUAL',
          triggeredByEmail: 'test@example.de',
          input,
        });
        otherSnaps.push(snap.id);
        return snap.versionNumber;
      };
      const unrelated = (tp: string) => member(`unrel-${sfx}.example.de`, 'Unrelated', [], tp);
      w1 = await pub([own, unrelated('a')]);
      w2 = await pub([own, unrelated('b')]);
    });
    afterAll(async () => {
      await db('allowlist_fetches').where({ instance_id: other.instanceId }).del();
      await db('bundle_versions').whereIn('id', otherSnaps).del();
      await removeSites([other]);
    });

    it('is NORMAL when the versions differ only outside the site view', async () => {
      await recordAllowListFetch(other.instanceId, w1, 'DSF');
      const r = await allowListOutdatedNotices(other.instanceId);
      expect(r).toHaveLength(1);
      expect(r[0].severity).toBe('NORMAL');
      expect(r[0].params).toMatchObject({ hrp: [], dms: [], more: 0 });
      expect(w2).toBeGreaterThan(w1);
    });

    it('evicts the old key of the instance once a newer version is cached', async () => {
      await db('allowlist_fetches').where({ instance_id: other.instanceId }).del();
      await recordAllowListFetch(other.instanceId, w1, 'DSF');
      await allowListOutdatedNotices(other.instanceId);
      expect(__cacheSizeForTests()).toBe(1);
      await recordAllowListFetch(other.instanceId, 0, 'DSF');
      await allowListOutdatedNotices(other.instanceId);
      expect(__cacheSizeForTests()).toBe(1);
    });

    it('caches a failed computation as empty and does not retry on the next poll', async () => {
      await db('allowlist_fetches').where({ instance_id: other.instanceId }).del();
      await recordAllowListFetch(other.instanceId, w1, 'DSF');
      const spy = jest.spyOn(changeDetect, 'detectChange').mockRejectedValue(new Error('boom'));
      try {
        expect(await allowListOutdatedNotices(other.instanceId)).toEqual([]);
        expect(await allowListOutdatedNotices(other.instanceId)).toEqual([]);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });

    it('is IMPORTANT when the baseline is not comparable', async () => {
      await db('allowlist_fetches').where({ instance_id: other.instanceId }).del();
      await recordAllowListFetch(other.instanceId, 0, 'DSF');
      const r = await allowListOutdatedNotices(other.instanceId);
      expect(r).toHaveLength(1);
      expect(r[0].severity).toBe('IMPORTANT');
      expect(r[0].params).toMatchObject({ hrp: [], dms: [], more: 0 });
    });
  });
});
