/**
 * admin-support-services.test.ts – approval-contacts, incident-recipients and
 * parentOrganizations services against the test DB: live contact e-mails per instance,
 * the SECURITY > DSF_ADMIN > organization e-mail recipient fallback, and the parent
 * organization options (known Verbuende plus parents used by live memberships).
 * Dependencies: db, helpers/allowListSites, the three services
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';
import { getContactEmailsForInstances } from '../services/approval-contacts.service';
import { siteRecipients } from '../services/incident-recipients.service';
import { listParentOrganizations } from '../services/parentOrganizations.service';

const sites: Site[] = [];

async function addContact(orgId: string, email: string, types: string[]): Promise<string> {
  const id = uuidv4();
  await db('contacts').insert({
    id,
    organization_id: orgId,
    types: JSON.stringify(types),
    name: 'Test Contact',
    email,
    created_at: new Date(),
    updated_at: new Date(),
  });
  return id;
}

afterAll(async () => {
  await removeSites(sites);
});

describe('approval-contacts.service', () => {
  it('returns an empty map for no instance ids without querying', async () => {
    expect((await getContactEmailsForInstances([])).size).toBe(0);
  });

  it('maps contact id to current e-mail per instance and de-duplicates ids', async () => {
    const a = await seedSite({ label: 'ac-a', approval: null });
    const b = await seedSite({ label: 'ac-b', approval: null });
    sites.push(a, b);
    const c1 = await addContact(a.orgId, `c1@${a.orgId}`, ['MEDIC']);
    const c2 = await addContact(a.orgId, `c2@${a.orgId}`, ['SECURITY']);
    const map = await getContactEmailsForInstances([a.instanceId, b.instanceId, a.instanceId]);
    expect(map.get(a.instanceId)).toEqual({ [c1]: `c1@${a.orgId}`, [c2]: `c2@${a.orgId}` });
    expect(map.has(b.instanceId)).toBe(false);
  });

  it('yields an empty map instead of throwing when the lookup fails', async () => {
    // An id array containing a non-string makes the driver reject; the service must swallow it.
    const map = await getContactEmailsForInstances([{ bad: true } as unknown as string]);
    expect(map.size).toBe(0);
  });
});

describe('incident-recipients.service siteRecipients', () => {
  it('prefers SECURITY contacts, then DSF_ADMIN, then the organization e-mail', async () => {
    const sec = await seedSite({ label: 'ir-sec', approval: null });
    const adm = await seedSite({ label: 'ir-adm', approval: null });
    const none = await seedSite({ label: 'ir-none', approval: null });
    sites.push(sec, adm, none);
    await addContact(sec.orgId, `  Sec-Contact@${sec.orgId}  `, ['SECURITY', 'MEDIC']);
    await addContact(sec.orgId, `dsfadmin@${sec.orgId}`, ['DSF_ADMIN']);
    await addContact(adm.orgId, `only-admin@${adm.orgId}`, ['DSF_ADMIN']);
    await addContact(adm.orgId, `medic@${adm.orgId}`, ['MEDIC']);

    const all = await siteRecipients();
    expect(all).toContain(`sec-contact@${sec.orgId}`);
    expect(all).not.toContain(`dsfadmin@${sec.orgId}`);
    expect(all).not.toContain(sec.email);
    expect(all).toContain(`only-admin@${adm.orgId}`);
    expect(all).not.toContain(`medic@${adm.orgId}`);
    expect(all).not.toContain(adm.email);
    expect(all).toContain(none.email.toLowerCase());
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('parentOrganizations.service', () => {
  it('lists the known Verbuende first and counts only live memberships', async () => {
    const parent = `parent-${Date.now().toString(36)}.example.de`;
    const site = await seedSite({
      label: 'po-site',
      approval: null,
      memberships: [
        { parent, roles: ['DIC'] },
        { parent, roles: ['HRP'] },
        { parent, roles: ['DIC'], deleted: true },
        { parent: 'eyematics.org', roles: ['DIC'] },
      ],
    });
    sites.push(site);

    const options = await listParentOrganizations();
    const known = options.filter((o) => o.known);
    expect(known.map((o) => o.identifier)).toContain('netzwerk-universitaetsmedizin.de');
    const firstUnknown = options.findIndex((o) => !o.known);
    expect(options.slice(0, firstUnknown).every((o) => o.known)).toBe(true);

    const used = options.find((o) => o.identifier === parent);
    expect(used).toMatchObject({ known: false, usedBy: 2, name: parent });
    const eye = options.find((o) => o.identifier === 'eyematics.org');
    expect(eye).toMatchObject({ known: true, name: 'Eyematics' });
    expect(eye!.usedBy).toBeGreaterThanOrEqual(1);
  });
});
