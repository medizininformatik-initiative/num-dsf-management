/**
 * site-bundle-notice.service.test.ts – notifyAllSitesOfVersion mails every
 * contact of every live (not removed) site about a bundle version, one mail per
 * contact in the contact's language; one failing send never stops the rest.
 * Dependencies: db/connection, helpers/allowListSites, site-bundle-notice.service,
 *               notification.service (mocked)
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';

jest.mock('../services/notification.service', () => ({
  ...jest.requireActual('../services/notification.service'),
  sendApprovedBundleNotification: jest.fn().mockResolvedValue(undefined),
}));

import { sendApprovedBundleNotification } from '../services/notification.service';
import { notifyAllSitesOfVersion } from '../services/site-bundle-notice.service';

const send = sendApprovedBundleNotification as jest.Mock;

describe('site-bundle-notice.service – notifyAllSitesOfVersion', () => {
  const sites: Site[] = [];
  const versionId = uuidv4();
  const versionNumber = 987000 + Math.floor(Math.random() * 999);
  let live: Site;
  let removed: Site;
  let noContacts: Site;
  let all: string[] = [];

  const addContact = async (site: Site, email: string, language: string) =>
    db('contacts').insert({
      id: uuidv4(),
      organization_id: site.orgId,
      types: JSON.stringify(['MEDIC']),
      name: 'N',
      email,
      email_validated: false,
      language,
      created_at: new Date(),
      updated_at: new Date(),
    });

  beforeAll(async () => {
    live = await seedSite({ label: 'sbn-live' });
    removed = await seedSite({ label: 'sbn-removed' });
    noContacts = await seedSite({ label: 'sbn-none' });
    sites.push(live, removed, noContacts);
    await addContact(live, `de-${live.orgId}`, 'de');
    await addContact(live, `en-${live.orgId}`, 'en');
    await addContact(live, `xx-${live.orgId}`, 'xx');
    await addContact(removed, `gone-${removed.orgId}`, 'de');
    await db('instances').where({ id: removed.instanceId }).update({ removed_at: new Date() });
    await db('bundle_versions').insert({
      id: versionId,
      version_number: versionNumber,
      triggered_by: 'MANUAL',
      triggered_by_email: 'sbn@test.example.de',
      content_hash: 'c'.repeat(64),
      signature: 'sig',
      bundle_json: JSON.stringify({ resourceType: 'Bundle', entry: [] }),
    });
    all = [`de-${live.orgId}`, `en-${live.orgId}`, `xx-${live.orgId}`];
  });

  afterAll(async () => {
    await db('bundle_versions').where({ id: versionId }).del();
    await removeSites(sites);
  });

  beforeEach(() => send.mockClear().mockResolvedValue(undefined));

  const mine = (): Array<[{ email: string; language: string }, { bundleVersionNumber: number }]> =>
    send.mock.calls.filter(
      ([c]) => c.email.endsWith('.example.de') && /^(de|en|xx|gone)-/.test(c.email),
    );

  it('mails each contact of each live site in its language and skips removed sites', async () => {
    const n = await notifyAllSitesOfVersion(versionId);
    expect(n).toBeGreaterThanOrEqual(1);
    const calls = mine().filter(([c]) => all.includes(c.email) || c.email.startsWith('gone-'));
    expect(calls.map(([c]) => c.email).sort()).toEqual([...all].sort());
    const byEmail = Object.fromEntries(calls.map(([c, o]) => [c.email, [c.language, o]]));
    expect(byEmail[`de-${live.orgId}`][0]).toBe('de');
    expect(byEmail[`en-${live.orgId}`][0]).toBe('en');
    expect(byEmail[`xx-${live.orgId}`][0]).toBe('de'); // unknown language -> German
    expect(
      (byEmail[`de-${live.orgId}`][1] as { bundleVersionNumber: number }).bundleVersionNumber,
    ).toBe(versionNumber);
  });

  it('a failing send for one contact does not stop the others', async () => {
    send.mockImplementation(async (c: { email: string }) => {
      if (c.email === `de-${live.orgId}`) throw new Error('smtp down');
    });
    await expect(notifyAllSitesOfVersion(versionId)).resolves.toBeGreaterThanOrEqual(1);
    const emails = send.mock.calls.map(([c]) => c.email);
    expect(emails).toContain(`de-${live.orgId}`);
    expect(emails).toContain(`en-${live.orgId}`);
  });

  it('returns 0 for an unknown version', async () => {
    await expect(notifyAllSitesOfVersion(uuidv4())).resolves.toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
});
