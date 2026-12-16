/**
 * allowlist-change-detect.test.ts – change detection between two published
 * allow-list versions: urgency for an HRP partner whose thumbprint changes,
 * identical versions, and a baseline that cannot be rendered.
 *
 * Versions are stored with crafted inputs; sites are unique (.example.de).
 * Dependencies: db/connection, helpers/allowListSites, bundle-versions.service,
 *               allowlist-change-detect
 */
import crypto from 'crypto';
import { db } from '../db/connection';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';
import type { AllowListMember } from '../lib/allowListBundle';
import type { StoredAllowListInput } from '../lib/allowListInput';
import { createSnapshot } from '../services/bundle-versions.service';
import { detectChange } from '../services/allowlist-change-detect';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const HUB = `hubd-${sfx}.example.de`;
const thumb = (s: string) => crypto.createHash('sha512').update(s).digest('hex');

function member(
  id: string,
  name: string,
  parent: string,
  roles: string[],
  tp = id,
): AllowListMember {
  const endpoint = `dsf.${id}`;
  return {
    identifier: id,
    name,
    thumbprints: [thumb(tp)],
    endpoints: [{ identifier: endpoint, name: null, address: `https://${endpoint}/fhir` }],
    affiliations: [{ parent, endpoint, roles }],
    removedAffiliations: [],
  };
}

let site: Site;
let own: AllowListMember;
let endpointIds: string[];
const snapshotIds: string[] = [];
const hrpId = `hrpd-${sfx}.example.de`;
const hrp = (tp: string) => member(hrpId, `HRP ${sfx}`, HUB, ['HRP'], tp);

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

let v1 = 0;
let v1b = 0;
let v2 = 0;

beforeAll(async () => {
  site = await seedSite({ label: 'detect' });
  own = member(site.orgId, site.name, HUB, ['DIC']);
  endpointIds = (
    (await db('endpoints').where({ organization_id: site.orgId }).select('identifier')) as Array<{
      identifier: string;
    }>
  ).map((e) => e.identifier);
  v1 = await publish([own, hrp('one')]);
  v1b = await publish([own, hrp('one')]);
  v2 = await publish([own, hrp('two')]);
});

afterAll(async () => {
  await db('bundle_versions').whereIn('id', snapshotIds).del();
  await removeSites([site]);
});

describe('detectChange', () => {
  it('is URGENT when an HRP partner thumbprint changes', async () => {
    const r = await detectChange(site.instanceId, site.orgId, endpointIds, v1, v2);
    expect(r.changed).toBe(true);
    expect(r.urgency.urgency).toBe('URGENT');
    expect(r.urgency.hrp).toEqual([hrpId]);
    expect(r.diff?.changed).toContain(hrpId);
  });

  it('reports no change for identical versions', async () => {
    const r = await detectChange(site.instanceId, site.orgId, endpointIds, v1, v1b);
    expect(r.changed).toBe(false);
    expect(r.diff).toBeNull();
    expect(r.urgency.urgency).toBe('NORMAL');
  });

  it('returns diff null when the baseline cannot be rendered', async () => {
    const r = await detectChange(site.instanceId, site.orgId, endpointIds, 0, v2);
    expect(r.changed).toBe(true);
    expect(r.diff).toBeNull();
    expect(r.urgency.urgency).toBe('NORMAL');
  });
});
