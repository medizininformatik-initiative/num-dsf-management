/**
 * noDsfAdmin.test.ts – notice for an organization without DSF_ADMIN contact.
 * Dependencies: db/connection, helpers/allowListSites, services/notices/noDsfAdmin
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../../db/connection';
import { removeSites, seedSite, type Site } from '../helpers/allowListSites';
import { noDsfAdminNotices } from '../../services/notices/noDsfAdmin';

let site: Site;
beforeAll(async () => {
  site = await seedSite({ label: 'noadm' });
});
afterAll(async () => {
  await db('contacts').where({ organization_id: site.orgId }).del();
  await removeSites([site]);
});

async function addContact(types: string[]): Promise<void> {
  await db('contacts').insert({
    id: uuidv4(),
    organization_id: site.orgId,
    types: JSON.stringify(types),
    name: 'N',
    email: `c-${uuidv4()}@${site.orgId}`,
    created_at: new Date(),
    updated_at: new Date(),
  });
}

describe('noDsfAdminNotices', () => {
  it('returns one IMPORTANT notice without any DSF_ADMIN contact', async () => {
    await addContact(['MEDIC']);
    const r = await noDsfAdminNotices(site.instanceId);
    expect(r).toHaveLength(1);
    expect(r[0].key).toBe(`no-dsf-admin:${site.orgId}`);
    expect(r[0].severity).toBe('IMPORTANT');
    expect(r[0].kind).toBe('STATE');
  });

  it('returns nothing once a DSF_ADMIN contact exists', async () => {
    await addContact(['MEDIC', 'DSF_ADMIN']);
    expect(await noDsfAdminNotices(site.instanceId)).toEqual([]);
  });
});
