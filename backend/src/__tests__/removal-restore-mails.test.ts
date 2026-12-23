/**
 * removal-restore-mails.test.ts – recipients and payloads of the mails sent for
 * site removals (request / cancel / confirm) and bundle restores (request /
 * approve / reject / cancel). Mail senders are mocked; they never block.
 * Dependencies: db/connection, lib/adminGrants, helpers/allowListSites,
 *               instance-removal.service, bundle-restore.service,
 *               notification.service + site-bundle-notice.service (mocked)
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { signGrant } from '../lib/adminGrants';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';

jest.mock('../services/notification.service', () => ({
  ...jest.requireActual('../services/notification.service'),
  sendInstanceRemovalEmail: jest.fn().mockResolvedValue(undefined),
  sendBundleRestoreEmail: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/site-bundle-notice.service', () => ({
  notifyAllSitesOfVersion: jest.fn().mockResolvedValue(0),
  sendApprovedBundleToContacts: jest.fn().mockResolvedValue(undefined),
}));

import { sendBundleRestoreEmail, sendInstanceRemovalEmail } from '../services/notification.service';
import { notifyAllSitesOfVersion } from '../services/site-bundle-notice.service';
import * as removal from '../services/instance-removal.service';
import * as restore from '../services/bundle-restore.service';

const removalMail = sendInstanceRemovalEmail as jest.Mock;
const restoreMail = sendBundleRestoreEmail as jest.Mock;
const notifySites = notifyAllSitesOfVersion as jest.Mock;

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const A = `rrm-a-${sfx}@site-a.example.de`;
const B = `rrm-b-${sfx}@site-b.example.de`;
const C = `rrm-c-${sfx}@site-c.example.de`;
const sites: Site[] = [];
const versionIds: string[] = [];
let target: Site;

async function grant(email: string): Promise<void> {
  await db('email_whitelist').insert({ id: uuidv4(), email, created_at: new Date() });
  const at = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email,
    granted_at: at,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(email, at, 'SYSTEM:test', 'SYSTEM:test'),
  });
}

async function insertVersion(): Promise<string> {
  const id = uuidv4();
  await db('bundle_versions').insert({
    id,
    version_number: 986000 + Math.floor(Math.random() * 9000),
    triggered_by: 'MANUAL',
    triggered_by_email: A,
    content_hash: 'd'.repeat(64),
    signature: 'sig',
    bundle_json: JSON.stringify({ resourceType: 'Bundle', entry: [] }),
    input_json: JSON.stringify({ members: [], removed: [], parentNames: {} }),
  });
  versionIds.push(id);
  return id;
}

beforeAll(async () => {
  await Promise.all([A, B, C].map(grant));
  target = await seedSite({ label: 'rrm-target' });
  sites.push(target);
});

afterAll(async () => {
  await db('instance_removal_requests').where({ instance_id: target.instanceId }).del();
  await db('bundle_restore_requests').whereIn('requested_by', [A, B, C]).del();
  await db('bundle_versions').whereIn('id', versionIds).del();
  await db('bundle_versions').whereIn('triggered_by_email', [A, B, C]).del();
  await db('admin_grants').whereIn('email', [A, B, C]).del();
  await db('email_whitelist').whereIn('email', [A, B, C]).del();
  await db('audit_logs').whereIn('user_email', [A, B, C]).del();
  await removeSites(sites);
});

beforeEach(() => {
  removalMail.mockClear().mockResolvedValue(undefined);
  restoreMail.mockClear().mockResolvedValue(undefined);
  notifySites.mockClear().mockResolvedValue(0);
});

/** Mails are fire-and-forget (they query the admins first): wait until n were sent. */
async function flush(mock: jest.Mock, n = 1): Promise<void> {
  for (let i = 0; i < 100 && mock.mock.calls.length < n; i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('site removal mails', () => {
  it('request goes to the other admins, with the reason, not to the requester', async () => {
    const r = await removal.requestRemoval(target.instanceId, 'closed down', A, '1.1.1.1');
    await flush(removalMail);
    const [to, opts] = removalMail.mock.calls[0];
    expect(to).toEqual(expect.arrayContaining([B, C]));
    expect(to).not.toContain(A);
    expect(opts).toMatchObject({
      event: 'requested',
      audience: 'admins',
      requestedBy: A,
      reason: 'closed down',
      orgName: target.name,
    });

    removalMail.mockClear();
    await removal.cancelRemoval(r.id, A, '1.1.1.1');
    await flush(removalMail);
    const [cto, copts] = removalMail.mock.calls[0];
    expect(cto).toEqual(expect.arrayContaining([A, B, C]));
    expect(copts).toMatchObject({ event: 'cancelled', audience: 'admins' });
  });

  it('confirm mails the admins and the site contact captured before the removal', async () => {
    const contact = `contact-${target.orgId}`;
    await db('contacts').insert({
      id: uuidv4(),
      organization_id: target.orgId,
      types: JSON.stringify(['DSF_ADMIN']),
      name: 'N',
      email: contact,
      email_validated: false,
      language: 'de',
      created_at: new Date(),
      updated_at: new Date(),
    });
    const r = await removal.requestRemoval(target.instanceId, 'bye', A, '1.1.1.1');
    await flush(removalMail); // the request mail is still in flight
    removalMail.mockClear();
    await removal.confirmRemoval(r.id, B, '1.1.1.1');
    await flush(removalMail, 2);
    const calls = removalMail.mock.calls;
    expect(calls).toHaveLength(2);
    const admins = calls.find(([, o]) => o.audience === 'admins');
    const site = calls.find(([, o]) => o.audience === 'site');
    expect(admins?.[0]).toEqual(expect.arrayContaining([A, B, C]));
    expect(admins?.[1]).toMatchObject({ event: 'confirmed', decidedBy: B });
    expect(site?.[0]).toEqual([contact]);
    expect(site?.[1]).toMatchObject({ event: 'confirmed', audience: 'site' });
    const inst = await db('instances').where({ id: target.instanceId }).first('removed_at');
    expect(inst.removed_at).not.toBeNull();
  });

  it('a rejecting mail function never fails the operation', async () => {
    const t2 = await seedSite({ label: 'rrm-target2' });
    sites.push(t2);
    removalMail.mockRejectedValue(new Error('smtp down'));
    const r = await removal.requestRemoval(t2.instanceId, 'x', A, '1.1.1.1');
    const done = await removal.confirmRemoval(r.id, B, '1.1.1.1');
    expect(done.removal.status).toBe('CONFIRMED');
    await db('instance_removal_requests').where({ instance_id: t2.instanceId }).del();
  });
});

describe('bundle restore mails', () => {
  let sourceId = '';
  beforeAll(async () => {
    sourceId = await insertVersion();
  });

  afterEach(async () => {
    await db('bundle_restore_requests').whereIn('requested_by', [A, B, C]).del();
  });

  it('request goes to the other admins with the source version', async () => {
    await restore.createRestoreRequest(sourceId, 'why', A);
    await flush(restoreMail);
    const [to, opts] = restoreMail.mock.calls[0];
    expect(to).toEqual(expect.arrayContaining([B, C]));
    expect(to).not.toContain(A);
    expect(opts).toMatchObject({ event: 'requested', requestedBy: A, reason: 'why' });
    expect(typeof opts.sourceVersion).toBe('number');
  });

  it('reject and cancel go to the requester only', async () => {
    const r1 = await restore.createRestoreRequest(sourceId, 'why', A);
    await flush(restoreMail);
    restoreMail.mockClear();
    await restore.rejectRestoreRequest(r1.id, B, 'no');
    await flush(restoreMail);
    expect(restoreMail.mock.calls[0][0]).toEqual([A]);
    expect(restoreMail.mock.calls[0][1]).toMatchObject({ event: 'rejected', comment: 'no' });

    restoreMail.mockClear();
    const r2 = await restore.createRestoreRequest(sourceId, 'again', A);
    await flush(restoreMail);
    restoreMail.mockClear();
    await restore.cancelRestoreRequest(r2.id, A);
    await flush(restoreMail);
    expect(restoreMail.mock.calls[0][0]).toEqual([A]);
    expect(restoreMail.mock.calls[0][1]).toMatchObject({ event: 'cancelled' });
  });

  it('approve mails all admins and notifies the sites of the new version', async () => {
    const r = await restore.createRestoreRequest(sourceId, 'why', A);
    await flush(restoreMail);
    restoreMail.mockClear();
    const res = await restore.approveRestoreRequest(r.id, B);
    await flush(restoreMail);
    versionIds.push(res.id);
    const [to, opts] = restoreMail.mock.calls[0];
    expect(to).toEqual(expect.arrayContaining([A, B, C]));
    expect(opts).toMatchObject({
      event: 'approved',
      resultingVersion: res.versionNumber,
      decidedBy: B,
    });
    expect(notifySites).toHaveBeenCalledTimes(1);
    expect(notifySites).toHaveBeenCalledWith(res.id);
  });

  it('a rejecting mail function does not fail the request', async () => {
    restoreMail.mockRejectedValue(new Error('smtp down'));
    await expect(restore.createRestoreRequest(sourceId, 'why', A)).resolves.toBeDefined();
  });
});
