/**
 * approval-active-admins.service.test.ts – Only verified, whitelisted and unlocked admins count:
 * the approval of a locked signer counts nowhere, locking, demoting or removing an account
 * withdraws its approvals of pending requests, and the admin lookup compares the address exactly.
 * Dependencies: db/connection, lib/adminGrants, approval.service, admin-users.service,
 *               approval-silent-consent.service, approval-reminder.service (mocked),
 *               helpers/admins, helpers/allowListSites
 */
jest.mock('../services/approval-reminder.service', () => ({
  notifyImiOnSubmit: jest.fn().mockResolvedValue(undefined),
  notifyImiOnFirstApproval: jest.fn().mockResolvedValue(undefined),
  notifySiteOnApproval: jest.fn().mockResolvedValue(undefined),
}));

import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { activeAdminEmails, isActiveAdminEmail, isVerifiedAdminEmail } from '../lib/adminGrants';
import {
  approveRequest,
  getApprovalStatus,
  getCountingSignaturesForRequests,
  submitApproval,
} from '../services/approval.service';
import { runSilentConsentSweep } from '../services/approval-silent-consent.service';
import {
  demoteAdmin,
  lockWhitelistEntry,
  removeFromWhitelist,
  unlockWhitelistEntry,
} from '../services/admin-users.service';
import { removeAdmins, seedAdmins, type TestAdmin } from './helpers/admins';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const sites: Site[] = [];
const created: TestAdmin[] = [];
let a: TestAdmin;
let b: TestAdmin;
let c: TestAdmin;

beforeAll(async () => {
  ({ a, b, c } = await seedAdmins({
    a: `active-a-${sfx}@uni-a.example.de`,
    b: `active-b-${sfx}@uni-b.example.de`,
    c: `active-c-${sfx}@uni-c.example.de`,
  }));
  created.push(a, b, c);
});

afterEach(async () => {
  await db('email_whitelist')
    .whereIn(
      'email',
      created.map((x) => x.email),
    )
    .update({ locked_at: null, locked_by: null, locked_reason: null });
});

afterAll(async () => {
  const ids = sites.map((s) => s.instanceId);
  const requests = await db('approval_requests').whereIn('instance_id', ids).pluck('id');
  await db('bundle_versions').whereIn('approval_request_id', requests).del();
  await db('audit_logs').whereIn('instance_id', ids).del();
  await removeSites(sites);
  await removeAdmins(created);
});

async function submit(label: string): Promise<{ site: Site; id: string }> {
  const site = await seedSite({ label, approval: null });
  sites.push(site);
  const request = await submitApproval(site.instanceId, site.email, '127.0.0.1', false);
  return { site, id: request.id as string };
}

const age = (id: string) =>
  db('approval_signatures')
    .where({ approval_request_id: id })
    .update({ signed_at: new Date(Date.now() - 8 * 86_400_000) });

const statusOf = async (id: string) =>
  (await db('approval_requests').where({ id }).first()).status as string;

const signersOf = (id: string) =>
  db('approval_signatures').where({ approval_request_id: id }).pluck('admin_email');

/** Lock directly in the database, so that the signature stays in place. */
const lockRow = (email: string) =>
  db('email_whitelist').where({ email }).update({ locked_at: new Date() });

describe('verified and active admin lookup', () => {
  it('needs a grant, a whitelist row and no lock', async () => {
    expect(await isActiveAdminEmail(` ${a.email.toUpperCase()} `)).toBe(true);
    await lockRow(a.email);
    expect(await isActiveAdminEmail(a.email)).toBe(false);
    // A locked admin is still an admin, e.g. as the target of a certificate request.
    expect(await isVerifiedAdminEmail(a.email)).toBe(true);
    expect(await activeAdminEmails([a.email, b.email])).toEqual(new Set([b.email]));
    const { d } = await seedAdmins({ d: `active-d-${sfx}@uni-d.example.de` });
    created.push(d);
    await db('email_whitelist').where({ email: d.email }).del();
    expect(await isActiveAdminEmail(d.email)).toBe(false);
  });

  it('compares the address exactly, not by the database collation', async () => {
    const accented = a.email.replace('active', 'áctive');
    expect(await isVerifiedAdminEmail(accented)).toBe(false);
    expect(await isActiveAdminEmail(accented)).toBe(false);
  });
});

describe('approvals of a locked signer', () => {
  it('count neither in the sweep nor in the status nor in the pending list', async () => {
    const { site, id } = await submit('active-sweep');
    await approveRequest(id, a.email);
    await age(id);
    await lockRow(a.email);

    await runSilentConsentSweep();

    expect(await statusOf(id)).toBe('PENDING');
    const status = await getApprovalStatus(site.instanceId);
    expect(status?.fourEyes).toMatchObject({ approvals: 0, silentConsentAt: null });
    expect((await getCountingSignaturesForRequests([id])).get(id) ?? []).toEqual([]);
  });

  it('do not complete an approval: one new approval leaves the request PENDING', async () => {
    const { id } = await submit('active-approve');
    await approveRequest(id, a.email);
    await lockRow(a.email);
    expect((await approveRequest(id, b.email)).status).toBe('PENDING');
    expect((await approveRequest(id, c.email)).status).toBe('APPROVED');
  });

  it('are not accepted as a new approval either', async () => {
    const { id } = await submit('active-locked-approver');
    await lockRow(a.email);
    await expect(approveRequest(id, a.email)).rejects.toThrow('APPROVER_NOT_ADMIN');
    expect(await signersOf(id)).toEqual([]);
  });

  it('two counting approvals from different sites approve in the sweep', async () => {
    const { id } = await submit('active-two');
    await db('approval_signatures').insert(
      [a, b].map((admin) => ({
        id: uuidv4(),
        approval_request_id: id,
        admin_email: admin.email,
        admin_site: admin.email.split('@')[1],
        decision: 'APPROVE',
        signed_at: new Date(),
      })),
    );
    await runSilentConsentSweep();
    expect(await statusOf(id)).toBe('APPROVED');
    const audit = await db('audit_logs')
      .where({ resource_id: id, operation: 'APPROVE' })
      .first('diff_json');
    const diff =
      typeof audit.diff_json === 'string' ? JSON.parse(audit.diff_json) : audit.diff_json;
    expect(diff.silentConsent).toBe(false);
  });
});

describe('withdrawal of approvals on account changes', () => {
  const lastDiff = async (email: string) => {
    const rows = await db('audit_logs').where({ resource_id: email }).select('diff_json');
    return rows
      .map((r) => (typeof r.diff_json === 'string' ? JSON.parse(r.diff_json) : r.diff_json))
      .find((d) => d.withdrawnApprovals?.length);
  };

  it('lock then unlock does not revive the approval, and the admin can sign again', async () => {
    const { id } = await submit('active-unlock');
    await approveRequest(id, a.email);
    await lockWhitelistEntry(a.email, b.email, 'test', '127.0.0.1');
    await unlockWhitelistEntry(a.email, b.email, '127.0.0.1');
    expect(await signersOf(id)).toEqual([]);
    expect((await lastDiff(a.email)).withdrawnApprovals).toContain(id);
    expect((await approveRequest(id, a.email)).status).toBe('PENDING');
    expect(await signersOf(id)).toEqual([a.email]);
  });

  it('keeps the signatures of decided requests', async () => {
    const { id } = await submit('active-decided');
    await approveRequest(id, a.email);
    await approveRequest(id, b.email);
    await lockWhitelistEntry(a.email, b.email, 'test', '127.0.0.1');
    expect((await signersOf(id)).sort()).toEqual([a.email, b.email].sort());
  });

  it.each([
    ['demoting', (email: string, by: string) => demoteAdmin(email, by, '127.0.0.1')],
    ['removing', (email: string, by: string) => removeFromWhitelist(email, by, '127.0.0.1')],
  ])('%s an admin withdraws the pending approvals', async (word, act) => {
    const { x } = await seedAdmins({ x: `active-${word}-${sfx}@uni-x.example.de` });
    created.push(x);
    const { id } = await submit(`active-${word}`);
    await approveRequest(id, x.email);
    await act(x.email, b.email);
    expect(await signersOf(id)).toEqual([]);
    expect((await lastDiff(x.email)).withdrawnApprovals).toContain(id);
  });
});
