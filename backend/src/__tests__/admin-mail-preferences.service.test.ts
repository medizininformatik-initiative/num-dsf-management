/**
 * admin-mail-preferences.service.test.ts – per-admin opt-outs for approval mails: defaults,
 * recipient filtering, the last-recipient guard (incl. concurrency) and case handling.
 * Guard tests restrict the admin lookup to A and B (spy), so other suites' admins are untouched.
 * Dependencies: db, adminGrants (signGrant, listVerifiedAdminEmails), admin-mail-preferences.service
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import * as adminGrants from '../lib/adminGrants';
import { signGrant } from '../lib/adminGrants';
import {
  ADMIN_MAIL_EVENTS,
  adminRecipientsFor,
  getMailPreferences,
  setMailPreference,
  type AdminMailEvent,
} from '../services/admin-mail-preferences.service';

const SUFFIX = uuidv4().slice(0, 8);
const A = `mailpref-a-${SUFFIX}@site-a-${SUFFIX}.example.de`;
const B = `mailpref-b-${SUFFIX}@site-b-${SUFFIX}.example.de`;
const OUTSIDER = `mailpref-x-${SUFFIX}@site-x-${SUFFIX}.example.de`;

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

async function cleanPrefs(): Promise<void> {
  await db('admin_mail_preferences').whereIn('email', [A, B, OUTSIDER]).del();
}

/**
 * Restricts the verified-admin lookup to A and B for the duration of fn, so other suites' admins in
 * the shared test DB can neither change the outcome nor be disturbed (nothing is written for them).
 */
async function withMutedOthers(_event: AdminMailEvent, fn: () => Promise<void>): Promise<void> {
  const original = adminGrants.listVerifiedAdminEmails;
  const spy = jest
    .spyOn(adminGrants, 'listVerifiedAdminEmails')
    .mockImplementation(async () =>
      (await original()).filter((e) => [A, B].includes(e.toLowerCase())),
    );
  try {
    await fn();
  } finally {
    spy.mockRestore();
  }
}

beforeAll(async () => {
  await seedAdmin(A);
  await seedAdmin(B);
});

afterEach(cleanPrefs);

afterAll(async () => {
  await cleanPrefs();
  await db('admin_grants').whereIn('email', [A, B]).del();
  await db.destroy();
});

describe('admin mail preferences', () => {
  it('defaults to all events on', async () => {
    expect(await getMailPreferences(A)).toEqual({
      NEW_REQUEST: true,
      REMINDER: true,
      FIRST_APPROVAL: true,
      RESULT: true,
    });
  });

  it('excludes an admin who opted out', async () => {
    await setMailPreference(A, 'RESULT', false);
    const recipients = await adminRecipientsFor('RESULT');
    expect(recipients).not.toContain(A);
    expect(recipients).toContain(B);
    expect((await getMailPreferences(A)).RESULT).toBe(false);
  });

  it('refuses to switch off the last recipient of a guarded event', async () => {
    await withMutedOthers('NEW_REQUEST', async () => {
      await setMailPreference(B, 'NEW_REQUEST', false);
      await expect(setMailPreference(A, 'NEW_REQUEST', false)).rejects.toMatchObject({
        code: 'LAST_RECIPIENT',
      });
      expect(await adminRecipientsFor('NEW_REQUEST')).toContain(A);
    });
  });

  it('does not count a locked admin as a recipient for the guard', async () => {
    await db('email_whitelist').insert({
      email: B,
      created_at: new Date(),
      created_by: 'test',
      locked_at: new Date(),
    });
    try {
      await withMutedOthers('NEW_REQUEST', async () => {
        await expect(setMailPreference(A, 'NEW_REQUEST', false)).rejects.toMatchObject({
          code: 'LAST_RECIPIENT',
        });
      });
    } finally {
      await db('email_whitelist').where({ email: B }).del();
    }
  });

  it('allows the last recipient to drop RESULT', async () => {
    await withMutedOthers('RESULT', async () => {
      await setMailPreference(A, 'RESULT', false);
      await setMailPreference(B, 'RESULT', false);
      expect(await adminRecipientsFor('RESULT')).toEqual([]);
    });
  });

  it('switching back on always works', async () => {
    await withMutedOthers('REMINDER', async () => {
      await setMailPreference(B, 'REMINDER', false);
      await setMailPreference(A, 'REMINDER', true);
      await setMailPreference(B, 'REMINDER', true);
      expect(await adminRecipientsFor('REMINDER')).toEqual(expect.arrayContaining([A, B]));
    });
  });

  it('matches emails case-insensitively', async () => {
    await setMailPreference(A.toUpperCase(), 'RESULT', false);
    expect((await getMailPreferences(A)).RESULT).toBe(false);
    expect(await adminRecipientsFor('RESULT')).not.toContain(A);
  });

  it('ignores rows of non-admins', async () => {
    await db('admin_mail_preferences').insert({
      email: OUTSIDER,
      event: 'RESULT',
      enabled: false,
    });
    for (const event of ADMIN_MAIL_EVENTS) {
      expect(await adminRecipientsFor(event)).not.toContain(OUTSIDER);
    }
  });

  it('concurrent opt-out keeps one recipient', async () => {
    await withMutedOthers('REMINDER', async () => {
      const results = await Promise.allSettled([
        setMailPreference(A, 'REMINDER', false),
        setMailPreference(B, 'REMINDER', false),
      ]);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect((await adminRecipientsFor('REMINDER')).length).toBe(1);
    });
  });
});
