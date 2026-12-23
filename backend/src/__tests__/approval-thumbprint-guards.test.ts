/**
 * approval-thumbprint-guards.test.ts – Sites imported from an existing allow list have approved
 * thumbprints but no certificate rows. They must upload a certificate before submitting
 * (NO_CERTIFICATE; nothing is carried over from the approved snapshot), and approving a
 * snapshot without a thumbprint for an active site is refused (APPROVAL_WITHOUT_THUMBPRINT).
 * Dependencies: db, approval.service, helpers/allowListSites, helpers/admins
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { approveRequest, getApprovalStatus, submitApproval } from '../services/approval.service';
import { makeCertPem, removeSites, seedSite, type Site } from './helpers/allowListSites';
import { removeAdmins, seedAdmins } from './helpers/admins';

const ip = '127.0.0.1';
const sites: Site[] = [];

afterAll(async () => {
  await removeSites(sites);
});

function sha512Like(): string {
  return (uuidv4() + uuidv4() + uuidv4() + uuidv4()).replace(/-/g, '').slice(0, 128);
}

async function snapshotOf(requestId: string) {
  const row = await db('approval_requests').where({ id: requestId }).first('snapshot_json');
  return typeof row.snapshot_json === 'string' ? JSON.parse(row.snapshot_json) : row.snapshot_json;
}

/** An imported site: approved snapshot with thumbprints, no certificate rows, ONBOARDING login. */
async function seedImported(label: string, thumbprints: string[]) {
  const site = await seedSite({ label, certificate: false, approval: null });
  sites.push(site);
  const requestId = uuidv4();
  await db('approval_requests').insert({
    id: requestId,
    instance_id: site.instanceId,
    status: 'APPROVED',
    created_at: new Date(Date.now() - 60_000),
    submitted_at: new Date(Date.now() - 60_000),
    resolved_at: new Date(Date.now() - 60_000),
    snapshot_json: JSON.stringify({
      allowList: {
        version: 1,
        active: true,
        member: {
          identifier: site.orgId,
          name: site.name,
          thumbprints,
          endpoints: [],
          affiliations: [],
        },
        loginThumbprints: thumbprints,
      },
    }),
  });
  for (const t of thumbprints) {
    await db('org_login_certificates').insert({
      fingerprint: t,
      organization_id: site.orgId,
      certificate_id: null,
      source: 'ONBOARDING',
      created_by: 'test',
      created_at: new Date(),
    });
  }
  return { site, requestId };
}

describe('submitting without a certificate', () => {
  it('is refused with NO_CERTIFICATE for an active site, also with approved thumbprints', async () => {
    const { site } = await seedImported('nocert-imported', [sha512Like()]);
    await expect(submitApproval(site.instanceId, site.email, ip, false)).rejects.toThrow(
      'NO_CERTIFICATE',
    );
  });

  it('is refused with NO_CERTIFICATE for a site that never had one', async () => {
    const site = await seedSite({ label: 'nocert', certificate: false, approval: null });
    sites.push(site);
    await expect(submitApproval(site.instanceId, site.email, ip, false)).rejects.toThrow(
      'NO_CERTIFICATE',
    );
  });

  it('keeps NO_PUBLISHED_CERTIFICATE when certificates exist but none is published', async () => {
    const { site } = await seedImported('nopub', [sha512Like()]);
    await db('certificates').insert({
      id: uuidv4(),
      organization_id: site.orgId,
      pem: makeCertPem(`unpub.${site.orgId}`),
      subject: 'CN=unpub',
      thumbprint: uuidv4().replace(/-/g, ''),
      valid_until: new Date('2035-01-01'),
      created_at: new Date(),
      uploaded_by_admin: 0,
      publish_in_allowlist: 0,
      use_for_login: 1,
    });
    await expect(submitApproval(site.instanceId, site.email, ip, false)).rejects.toThrow(
      'NO_PUBLISHED_CERTIFICATE',
    );
  });

  it('is allowed for an inactive site (withdrawal) and for a site with a published certificate', async () => {
    const inactive = await seedSite({
      label: 'nocert-inactive',
      certificate: false,
      approval: null,
      active: false,
    });
    sites.push(inactive);
    expect((await submitApproval(inactive.instanceId, inactive.email, ip, false)).status).toBe(
      'PENDING',
    );
    const withCert = await seedSite({ label: 'withcert', approval: null });
    sites.push(withCert);
    expect((await submitApproval(withCert.instanceId, withCert.email, ip, false)).status).toBe(
      'PENDING',
    );
  });
});

describe('approving a snapshot without a thumbprint', () => {
  const approver = 'thumbprint-approver@imi.example.de';
  beforeAll(async () => {
    await seedAdmins({ approver });
  });
  afterAll(async () => {
    await removeAdmins([{ email: approver, id: '' }]);
  });

  async function pendingWith(site: Site, allowList: unknown) {
    const id = uuidv4();
    await db('approval_requests').insert({
      id,
      instance_id: site.instanceId,
      status: 'PENDING',
      created_at: new Date(),
      submitted_at: new Date(),
      snapshot_json: JSON.stringify(allowList === undefined ? {} : { allowList }),
    });
    return id;
  }
  const member = (site: Site, thumbprints: string[]) => ({
    version: 1,
    active: true,
    member: {
      identifier: site.orgId,
      name: site.name,
      thumbprints,
      endpoints: [],
      affiliations: [],
    },
  });

  it('is refused for an active site and leaves the request pending', async () => {
    const site = await seedSite({ label: 'appr-empty', approval: null });
    sites.push(site);
    const id = await pendingWith(site, member(site, []));
    await expect(approveRequest(id, approver, ip)).rejects.toThrow('APPROVAL_WITHOUT_THUMBPRINT');
    const row = await db('approval_requests').where({ id }).first('status');
    expect(row.status).toBe('PENDING');
    expect(
      await db('approval_signatures').where({ approval_request_id: id }).count('* as n'),
    ).toEqual([{ n: 0 }]);
  });

  it('is not refused for a legacy snapshot without an allowList section', async () => {
    const site = await seedSite({ label: 'appr-legacy', approval: null });
    sites.push(site);
    const id = await pendingWith(site, undefined);
    await expect(approveRequest(id, approver, ip)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });

  it('is not refused for an inactive site', async () => {
    const site = await seedSite({ label: 'appr-inactive', approval: null, active: false });
    sites.push(site);
    const id = await pendingWith(site, { ...member(site, []), active: false });
    await expect(approveRequest(id, approver, ip)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });

  it('is not refused when the snapshot lists a thumbprint', async () => {
    const site = await seedSite({ label: 'appr-ok', approval: null });
    sites.push(site);
    const id = await pendingWith(site, member(site, [sha512Like()]));
    await expect(approveRequest(id, approver, ip)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });
});
