/**
 * admin-mail-preferences.service.test.ts – per-admin opt-outs for approval mails: defaults,
 * recipient filtering, the last-recipient guard (incl. concurrency) and case handling.
 * Other verified admins in the shared test DB are opted out per event inside the tests.
 * Dependencies: db, adminGrants (signGrant, listVerifiedAdminEmails), admin-mail-preferences.service
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { listVerifiedAdminEmails, signGrant } from '../lib/adminGrants';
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

interface PrefRow {
  email: string;
  event: string;
  enabled: number | boolean;
}

/** Opts every verified admin except A and B out of one event; returns their prior rows. */
async function muteOthers(event: AdminMailEvent): Promise<{ others: string[]; prior: PrefRow[] }> {
  const others = (await listVerifiedAdminEmails())
    .map((e) => e.toLowerCase())
    .filter((e) => e !== A && e !== B);
  const prior: PrefRow[] = others.length
    ? await db('admin_mail_preferences')
        .whereIn('email', others)
        .andWhere({ event })
        .select('email', 'event', 'enabled')
    : [];
  for (const email of others) {
    await db('admin_mail_preferences')
      .insert({ email, event, enabled: false })
      .onConflict(['email', 'event'])
      .merge();
  }
  return { others, prior };
}

async function restoreOthers(
  state: { others: string[]; prior: PrefRow[] },
  event: AdminMailEvent,
): Promise<void> {
  if (state.others.length)
    await db('admin_mail_preferences').whereIn('email', state.others).andWhere({ event }).del();
  for (const row of state.prior) {
    await db('admin_mail_preferences').insert({ ...row, enabled: Boolean(row.enabled) });
  }
}

async function withMutedOthers(event: AdminMailEvent, fn: () => Promise<void>): Promise<void> {
  const state = await muteOthers(event);
  try {
    await fn();
  } finally {
    await restoreOthers(state, event);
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
    await db('admin_mail_preferences').insert({ email: OUTSIDER, event: 'RESULT', enabled: false });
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
