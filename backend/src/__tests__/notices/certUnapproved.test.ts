/**
 * certUnapproved.test.ts – own certificate vs latest approved snapshot.
 * Dependencies: db/connection, helpers/allowListSites, lib/certFingerprint, services/notices/certUnapproved
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../../db/connection';
import { removeSites, seedSite, type Site } from '../helpers/allowListSites';
import { sha512FingerprintFromPem } from '../../lib/certFingerprint';
import { certUnapprovedNotices } from '../../services/notices/certUnapproved';

let site: Site;
let certId: string;
let fp: string;
const extra: string[] = [];

beforeAll(async () => {
  site = await seedSite({ label: 'certun' });
  certId = (await db('certificates').where({ organization_id: site.orgId }).first('id')).id;
  fp = sha512FingerprintFromPem(site.certPem as string);
});
afterAll(async () => {
  await db('approval_requests').whereIn('id', extra).del();
  await removeSites([site]);
});

const snapshot = (thumbprints: string[]): string =>
  JSON.stringify({
    allowList: {
      version: 1,
      active: true,
      member: {
        identifier: site.orgId,
        thumbprints,
        endpoints: [],
        affiliations: [],
        removedAffiliations: [],
      },
    },
  });

async function setApproved(thumbprints: string[]): Promise<void> {
  await db('approval_requests')
    .where({ instance_id: site.instanceId, status: 'APPROVED' })
    .update({ snapshot_json: snapshot(thumbprints) });
}

describe('certUnapprovedNotices', () => {
  it('flags a certificate missing from the approved snapshot as IMPORTANT', async () => {
    await setApproved([]);
    const r = await certUnapprovedNotices(site.instanceId);
    expect(r).toHaveLength(1);
    expect(r[0].key).toBe(`cert-unapproved:${certId}`);
    expect(r[0].severity).toBe('IMPORTANT');
    expect(r[0].params.pending).toBeUndefined();
  });

  it('is NORMAL with pending=1 when a PENDING request contains it', async () => {
    const id = uuidv4();
    extra.push(id);
    await db('approval_requests').insert({
      id,
      instance_id: site.instanceId,
      status: 'PENDING',
      created_at: new Date(),
      submitted_at: new Date(),
      snapshot_json: snapshot([fp]),
    });
    const r = await certUnapprovedNotices(site.instanceId);
    expect(r).toHaveLength(1);
    expect(r[0].severity).toBe('NORMAL');
    expect(r[0].params.pending).toBe(1);
    await db('approval_requests').where({ id }).del();
  });

  it('returns nothing once the thumbprint is in the approved snapshot', async () => {
    await setApproved([fp]);
    expect(await certUnapprovedNotices(site.instanceId)).toEqual([]);
  });

  it('uses loginThumbprints for a login-only certificate', async () => {
    await db('certificates')
      .where({ id: certId })
      .update({ publish_in_allowlist: 0, use_for_login: 1 });
    await setApproved([]);
    expect(await certUnapprovedNotices(site.instanceId)).toHaveLength(1);
    const snap = JSON.parse(snapshot([]));
    snap.allowList.loginThumbprints = [fp];
    await db('approval_requests')
      .where({ instance_id: site.instanceId, status: 'APPROVED' })
      .update({ snapshot_json: JSON.stringify(snap) });
    expect(await certUnapprovedNotices(site.instanceId)).toEqual([]);
  });

  describe('legacy approved snapshot', () => {
    const setRaw = (value: unknown): Promise<number> =>
      db('approval_requests')
        .where({ instance_id: site.instanceId, status: 'APPROVED' })
        .update({ snapshot_json: JSON.stringify(value) });

    it('counts a certificate as approved when its id is listed', async () => {
      await setRaw({ certificates: [{ id: certId }] });
      expect(await certUnapprovedNotices(site.instanceId)).toEqual([]);
    });

    it('emits nothing when the snapshot has neither section', async () => {
      await setRaw({});
      expect(await certUnapprovedNotices(site.instanceId)).toEqual([]);
    });
  });
});
