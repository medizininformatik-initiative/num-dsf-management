/**
 * approval-second-approval.service.test.ts – A request submitted by an admin needs the approval
 * of two admins from different sites; silent consent applies to requests submitted by a site.
 * notification mails of the reminder service are mocked so nothing is sent.
 * Dependencies: db/connection, approval.service, approval-silent-consent.service,
 *               approval-reminder.service (mocked), helpers/admins, helpers/allowListSites
 */
jest.mock('../services/approval-reminder.service', () => ({
  notifyImiOnSubmit: jest.fn().mockResolvedValue(undefined),
  notifyImiOnFirstApproval: jest.fn().mockResolvedValue(undefined),
  notifySiteOnApproval: jest.fn().mockResolvedValue(undefined),
}));

import { db } from '../db/connection';
import { approveRequest, getApprovalStatus, submitApproval } from '../services/approval.service';
import { runSilentConsentSweep } from '../services/approval-silent-consent.service';
import { notifyImiOnFirstApproval } from '../services/approval-reminder.service';
import { removeAdmins, seedAdmins, type TestAdmin } from './helpers/admins';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const sites: Site[] = [];
let a: TestAdmin;
let b: TestAdmin;

beforeAll(async () => {
  ({ a, b } = await seedAdmins({
    a: `second-a-${sfx}@uni-a.example.de`,
    b: `second-b-${sfx}@uni-b.example.de`,
  }));
});

afterAll(async () => {
  const ids = sites.map((s) => s.instanceId);
  const requests = await db('approval_requests').whereIn('instance_id', ids).pluck('id');
  await db('bundle_versions').whereIn('approval_request_id', requests).del();
  await db('audit_logs').whereIn('instance_id', ids).del();
  await removeSites(sites);
  await removeAdmins([a, b]);
});

async function submit(label: string, byAdmin: boolean): Promise<{ site: Site; id: string }> {
  const site = await seedSite({ label, approval: null });
  sites.push(site);
  const submitter = byAdmin ? a.email : site.email;
  const request = await submitApproval(site.instanceId, submitter, '127.0.0.1', byAdmin);
  return { site, id: request.id as string };
}

/** Move the signatures of a request eight days into the past. */
const age = (id: string) =>
  db('approval_signatures')
    .where({ approval_request_id: id })
    .update({ signed_at: new Date(Date.now() - 8 * 86_400_000) });

const rowOf = (id: string) => db('approval_requests').where({ id }).first();

describe('requests submitted by an admin', () => {
  it('records who submitted and whether it was an admin', async () => {
    const byAdmin = await submit('second-rec-a', true);
    expect(await rowOf(byAdmin.id)).toMatchObject({
      submitted_by: a.email,
      submitted_by_admin: 1,
    });
    const bySite = await submit('second-rec-s', false);
    expect(await rowOf(bySite.id)).toMatchObject({
      submitted_by: bySite.site.email,
      submitted_by_admin: 0,
    });
  });

  it('stays PENDING with one approval older than the silent-consent window', async () => {
    const byAdmin = await submit('second-wait', true);
    const bySite = await submit('second-silent', false);
    expect(await approveRequest(byAdmin.id, a.email)).toEqual({
      status: 'PENDING',
      reason: 'AWAITING_SECOND_APPROVAL',
    });
    expect(await approveRequest(bySite.id, a.email)).toEqual({
      status: 'PENDING',
      reason: 'AWAITING_SECOND_OR_SILENT_CONSENT',
    });
    expect(notifyImiOnFirstApproval).toHaveBeenCalledWith(byAdmin.site.instanceId, a.email, false);
    expect(notifyImiOnFirstApproval).toHaveBeenCalledWith(bySite.site.instanceId, a.email, true);
    await age(byAdmin.id);
    await age(bySite.id);

    await runSilentConsentSweep();

    expect((await rowOf(byAdmin.id)).status).toBe('PENDING');
    expect((await rowOf(bySite.id)).status).toBe('APPROVED');
  });

  it('is approved by admins of two different sites, the submitter among them', async () => {
    const { id } = await submit('second-two', true);
    await approveRequest(id, a.email);
    expect((await approveRequest(id, b.email)).status).toBe('APPROVED');
    expect((await rowOf(id)).status).toBe('APPROVED');
  });

  it('reports that a second approval is required and dates no silent consent', async () => {
    const { site, id } = await submit('second-status', true);
    await approveRequest(id, b.email);
    const status = await getApprovalStatus(site.instanceId);
    expect(status?.submitted_by).toBe(a.email);
    expect(status?.submitted_by_admin).toBe(true);
    expect(status?.fourEyes).toEqual({
      approvals: 1,
      required: 2,
      silentConsentAt: null,
      secondApprovalRequired: true,
    });
  });
});
