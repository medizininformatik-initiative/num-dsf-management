/**
 * approval-mail-preferences.test.ts – the four approval admin mails skip admins who opted out,
 * and removing an admin from the whitelist drops their preference rows.
 * notification.service is mocked; real signed admin_grants rows feed the recipient lookup.
 * runApprovalReminders sweeps every stale PENDING request in the shared DB (the mailer is mocked, so
 * only last_reminded_at of foreign rows is touched); assertions are scoped to this suite's own org.
 * Dependencies: db, adminGrants (signGrant), approval-reminder.service, admin-users.service
 */
import { v4 as uuidv4 } from 'uuid';

jest.mock('../services/notification.service', () => ({
  sendAdminNewRequestEmail: jest.fn().mockResolvedValue(undefined),
  sendAdminReminderEmail: jest.fn().mockResolvedValue(undefined),
  sendAdminApprovalResultEmail: jest.fn().mockResolvedValue(undefined),
  sendAdminFirstApprovalEmail: jest.fn().mockResolvedValue(undefined),
  sendSiteApprovalResultEmail: jest.fn().mockResolvedValue(undefined),
  sendApprovedBundleNotification: jest.fn().mockResolvedValue(undefined),
  sendAccountNoticeEmail: jest.fn().mockResolvedValue(undefined),
}));

import { db } from '../db/connection';
import * as adminGrants from '../lib/adminGrants';
import { signGrant } from '../lib/adminGrants';
import {
  notifyImiOnSubmit,
  notifyImiOnFirstApproval,
  notifySiteOnApproval,
  runApprovalReminders,
} from '../services/approval-reminder.service';
import { removeFromWhitelist } from '../services/admin-users.service';
import {
  sendAdminNewRequestEmail,
  sendAdminReminderEmail,
  sendAdminApprovalResultEmail,
  sendAdminFirstApprovalEmail,
} from '../services/notification.service';
import { DAY_MS } from '../lib/time';

const SUFFIX = uuidv4().slice(0, 8);
const A = `apmail-a-${SUFFIX}@site-a-${SUFFIX}.example.de`;
const B = `apmail-b-${SUFFIX}@site-b-${SUFFIX}.example.de`;
const FIRST_APPROVER = `apmail-f-${SUFFIX}@site-f-${SUFFIX}.example.de`;
const REMOVER = `apmail-r-${SUFFIX}@site-r-${SUFFIX}.example.de`;
const LEAVER = `apmail-l-${SUFFIX}@site-l-${SUFFIX}.example.de`;

const userId = uuidv4();
const instanceId = uuidv4();
const orgId = `apmail-org-${SUFFIX}.example`;
const requestId = uuidv4();

async function seedAdmin(email: string): Promise<void> {
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(email, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
}

/** Recipients of the first mock call, optionally restricted to calls whose arg[idx] matches. */
function recipientsOf(mock: jest.Mock, idx?: number, value?: string): string[] {
  const call = mock.mock.calls.find((args) => idx === undefined || args[idx] === value);
  if (!call) throw new Error('mail function was not called');
  return (call[0] as string[]).map((e) => e.toLowerCase());
}

beforeAll(async () => {
  await seedAdmin(A);
  await seedAdmin(B);
  await seedAdmin(FIRST_APPROVER);
  await db('users').insert({
    id: userId,
    email: `${userId}@x.de`,
    totp_enabled: false,
    created_at: new Date(),
  });
  await db('instances').insert({
    id: instanceId,
    user_id: userId,
    label: `apmail-${SUFFIX}`,
    created_at: new Date(),
  });
  await db('organizations').insert({
    identifier: orgId,
    instance_id: instanceId,
    name: `Org ${orgId}`,
    active: 1,
    email: `org-${orgId}@x.de`,
    created_at: new Date(),
    updated_at: new Date(),
  });
  await db('approval_requests').insert({
    id: requestId,
    instance_id: instanceId,
    status: 'PENDING',
    created_at: new Date(Date.now() - 4 * DAY_MS),
    submitted_at: new Date(Date.now() - 4 * DAY_MS),
    last_reminded_at: null,
  });
});

afterAll(async () => {
  await db('pending_notifications')
    .where({ target_email: `org-${orgId}@x.de` })
    .del();
  await db('approval_requests').where({ id: requestId }).del();
  await db('organizations').where({ identifier: orgId }).del();
  await db('instances').where({ id: instanceId }).del();
  await db('users').where({ id: userId }).del();
  await db('admin_mail_preferences').whereIn('email', [A, B, FIRST_APPROVER, LEAVER]).del();
  await db('email_whitelist').whereIn('email', [LEAVER]).del();
  await db('admin_grants').whereIn('email', [A, B, FIRST_APPROVER]).del();
});

describe('approval admin mails respect per-admin preferences', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  async function optOut(event: string): Promise<void> {
    await db('admin_mail_preferences')
      .insert({ email: A, event, enabled: false })
      .onConflict(['email', 'event'])
      .merge();
  }

  afterEach(async () => {
    await db('admin_mail_preferences').where({ email: A }).del();
  });

  it('NEW_REQUEST skips an opted-out admin', async () => {
    await optOut('NEW_REQUEST');
    await notifyImiOnSubmit(requestId, instanceId, orgId, 'Org', 'site@x.de');
    const to = recipientsOf(sendAdminNewRequestEmail as jest.Mock);
    expect(to).toContain(B);
    expect(to).not.toContain(A);
  });

  it('REMINDER skips an opted-out admin', async () => {
    await optOut('REMINDER');
    await runApprovalReminders();
    const to = recipientsOf(sendAdminReminderEmail as jest.Mock, 2, orgId);
    expect(to).toContain(B);
    expect(to).not.toContain(A);
  });

  it('FIRST_APPROVAL skips an opted-out admin and still excludes the first approver', async () => {
    await optOut('FIRST_APPROVAL');
    await notifyImiOnFirstApproval(instanceId, FIRST_APPROVER, true);
    const to = recipientsOf(sendAdminFirstApprovalEmail as jest.Mock);
    expect(to).toContain(B);
    expect(to).not.toContain(A);
    expect(to).not.toContain(FIRST_APPROVER);
  });

  it('RESULT skips an opted-out admin', async () => {
    await optOut('RESULT');
    await notifySiteOnApproval(requestId, instanceId, 'APPROVED', null, FIRST_APPROVER);
    const to = recipientsOf(sendAdminApprovalResultEmail as jest.Mock);
    expect(to).toContain(B);
    expect(to).not.toContain(A);
  });

  it("removeFromWhitelist deletes the removed admin's preference rows", async () => {
    await db('email_whitelist').insert({
      email: LEAVER,
      created_at: new Date(),
      created_by: 'test',
    });
    await db('admin_mail_preferences').insert([
      { email: LEAVER, event: 'NEW_REQUEST', enabled: false },
      { email: LEAVER, event: 'RESULT', enabled: false },
    ]);
    await removeFromWhitelist(LEAVER, REMOVER);
    const rows = await db('admin_mail_preferences').where({ email: LEAVER });
    expect(rows).toHaveLength(0);
  });
});

describe('approval admin mails never end up without a recipient', () => {
  const C1 = `apmail-c1-${SUFFIX}@site-c1-${SUFFIX}.example.de`;
  const C2 = `apmail-c2-${SUFFIX}@site-c2-${SUFFIX}.example.de`;
  const C3 = `apmail-c3-${SUFFIX}@site-c3-${SUFFIX}.example.de`;
  const ALL = [C1, C2, C3];
  let spy: jest.SpyInstance;

  async function off(email: string, event: string): Promise<void> {
    await db('admin_mail_preferences').insert({ email, event, enabled: false });
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    // Only this block's admins count, so other suites' admins cannot change the outcome.
    const original = adminGrants.listVerifiedAdminEmails;
    spy = jest
      .spyOn(adminGrants, 'listVerifiedAdminEmails')
      .mockImplementation(async () =>
        (await original()).filter((e) => ALL.includes(e.toLowerCase())),
      );
    for (const e of ALL) {
      await seedAdmin(e);
      await db('email_whitelist').insert({
        email: e,
        created_at: new Date(),
        created_by: 'test',
      });
    }
  });

  afterEach(async () => {
    spy.mockRestore();
    await db('admin_mail_preferences').whereIn('email', ALL).del();
    await db('email_whitelist').whereIn('email', ALL).del();
    await db('admin_grants').whereIn('email', ALL).del();
  });

  it('falls back to the remaining admins when the only opted-in admin is removed', async () => {
    await off(C2, 'NEW_REQUEST');
    await off(C3, 'NEW_REQUEST');
    await removeFromWhitelist(C1, REMOVER);
    await notifyImiOnSubmit(requestId, instanceId, orgId, 'Org', 'site@x.de');
    const to = recipientsOf(sendAdminNewRequestEmail as jest.Mock);
    expect(to.sort()).toEqual([C2, C3]);
  });

  it('never mails a locked admin and falls back when the opted-in admin is locked', async () => {
    await off(C2, 'NEW_REQUEST');
    await off(C3, 'NEW_REQUEST');
    await db('email_whitelist').where({ email: C1 }).update({ locked_at: new Date() });
    await notifyImiOnSubmit(requestId, instanceId, orgId, 'Org', 'site@x.de');
    const to = recipientsOf(sendAdminNewRequestEmail as jest.Mock);
    expect(to).not.toContain(C1);
    expect(to.sort()).toEqual([C2, C3]);
  });

  it('FIRST_APPROVAL still reaches the others when the only opted-in admin is the first approver', async () => {
    await off(C1, 'FIRST_APPROVAL');
    await off(C3, 'FIRST_APPROVAL');
    await notifyImiOnFirstApproval(instanceId, C2, true);
    const to = recipientsOf(sendAdminFirstApprovalEmail as jest.Mock);
    expect(to.sort()).toEqual([C1, C3]);
  });
});
