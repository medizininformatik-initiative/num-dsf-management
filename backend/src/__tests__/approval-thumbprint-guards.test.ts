/**
 * approval-thumbprint-guards.test.ts – Sites imported from an existing allow list have approved
 * thumbprints but no certificate rows. A new submission carries those thumbprints over from the
 * latest approved snapshot (uploaded certificates stay authoritative), a submission without any
 * thumbprint is refused (NO_CERTIFICATE), and approving a snapshot without a thumbprint for an
 * active site is refused (APPROVAL_WITHOUT_THUMBPRINT).
 * Dependencies: db, approval.service, login-certificate-sync, helpers/allowListSites
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { approveRequest, getApprovalStatus, submitApproval } from '../services/approval.service';
import { syncLoginCertificatesFromApproval } from '../services/login-certificate-sync.service';
import { sha512FingerprintFromPem } from '../lib/certFingerprint';
import { makeCertPem, removeSites, seedSite, type Site } from './helpers/allowListSites';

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

describe('submit carries the approved thumbprints over', () => {
  it('takes them from the latest approved snapshot when no certificate row exists', async () => {
    const t = [sha512Like(), sha512Like()];
    const { site } = await seedImported('carry', t);
    const request = await submitApproval(site.instanceId, site.email, ip);
    const snap = await snapshotOf(request.id);
    expect([...snap.allowList.member.thumbprints].sort()).toEqual([...t].sort());
    expect([...snap.allowList.loginThumbprints].sort()).toEqual([...t].sort());
    expect(snap.certificates).toEqual([]);
  });

  it('does not read as a change since the approval', async () => {
    const { site } = await seedImported('carry-diff', [sha512Like()]);
    // Approve a submission that carried the thumbprints over: nothing changed afterwards.
    const request = await submitApproval(site.instanceId, site.email, ip);
    await db('approval_requests')
      .where({ id: request.id })
      .update({ status: 'APPROVED', resolved_at: new Date() });
    expect((await getApprovalStatus(site.instanceId))?.changedSinceApproval).toBe(false);
  });

  it('keeps the onboarding login entries through approval and the login sync', async () => {
    const t = [sha512Like()];
    const { site } = await seedImported('carry-login', t);
    const request = await submitApproval(site.instanceId, site.email, ip);
    await db('approval_requests')
      .where({ id: request.id })
      .update({ status: 'APPROVED', resolved_at: new Date() });
    const result = await syncLoginCertificatesFromApproval(request.id);
    expect(result).toEqual({ added: [], removed: [] });
    const rows = await db('org_login_certificates')
      .where({ organization_id: site.orgId })
      .select('fingerprint', 'source');
    expect(rows).toEqual([{ fingerprint: t[0], source: 'ONBOARDING' }]);
  });

  it('prefers uploaded certificates over the approved thumbprints', async () => {
    const { site } = await seedImported('carry-own', [sha512Like()]);
    const pem = makeCertPem(`own.${site.orgId}`);
    await db('certificates').insert({
      id: uuidv4(),
      organization_id: site.orgId,
      pem,
      subject: 'CN=own',
      thumbprint: uuidv4().replace(/-/g, ''),
      valid_until: new Date('2035-01-01'),
      created_at: new Date(),
      uploaded_by_admin: 0,
      publish_in_allowlist: 1,
      use_for_login: 1,
    });
    const request = await submitApproval(site.instanceId, site.email, ip);
    const snap = await snapshotOf(request.id);
    expect(snap.allowList.member.thumbprints).toEqual([sha512FingerprintFromPem(pem)]);
  });

  it('does not carry over when certificates exist but none is published', async () => {
    const { site } = await seedImported('carry-unpub', [sha512Like()]);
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
    await expect(submitApproval(site.instanceId, site.email, ip)).rejects.toThrow(
      'NO_PUBLISHED_CERTIFICATE',
    );
  });
});

describe('submit without any thumbprint', () => {
  it('is refused with NO_CERTIFICATE for an active site', async () => {
    const site = await seedSite({ label: 'nocert', certificate: false, approval: null });
    sites.push(site);
    await expect(submitApproval(site.instanceId, site.email, ip)).rejects.toThrow('NO_CERTIFICATE');
  });

  it('is refused when the approved snapshot has no thumbprints either', async () => {
    const { site } = await seedImported('nocert-empty', []);
    await expect(submitApproval(site.instanceId, site.email, ip)).rejects.toThrow('NO_CERTIFICATE');
  });

  it('is allowed for an inactive site (withdrawal)', async () => {
    const site = await seedSite({
      label: 'nocert-inactive',
      certificate: false,
      approval: null,
      active: false,
    });
    sites.push(site);
    const request = await submitApproval(site.instanceId, site.email, ip);
    expect(request.status).toBe('PENDING');
  });
});

describe('approving a snapshot without a thumbprint', () => {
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
    await expect(approveRequest(id, 'admin@imi.example.de', ip)).rejects.toThrow(
      'APPROVAL_WITHOUT_THUMBPRINT',
    );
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
    await expect(approveRequest(id, 'admin@imi.example.de', ip)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });

  it('is not refused for an inactive site', async () => {
    const site = await seedSite({ label: 'appr-inactive', approval: null, active: false });
    sites.push(site);
    const id = await pendingWith(site, { ...member(site, []), active: false });
    await expect(approveRequest(id, 'admin@imi.example.de', ip)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });

  it('is not refused when the snapshot lists a thumbprint', async () => {
    const site = await seedSite({ label: 'appr-ok', approval: null });
    sites.push(site);
    const id = await pendingWith(site, member(site, [sha512Like()]));
    await expect(approveRequest(id, 'admin@imi.example.de', ip)).resolves.toMatchObject({
      status: 'PENDING',
    });
  });
});
