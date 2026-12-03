/**
 * admin-mail-preferences.service.ts – per-admin opt-outs for the approval mails.
 * A missing row means enabled. Switching off NEW_REQUEST, REMINDER or FIRST_APPROVAL is refused
 * when that would leave no verified admin to receive the event (serialised by row locks on
 * admin_grants, held until the transaction ends).
 * Locked whitelist entries never count as recipients (same rule as the admin quorum). For a guarded
 * event with no opted-in recipient left (e.g. the last one was removed or locked) the mail falls back
 * to every verified, unlocked admin, so a request is never left unnoticed.
 * Dependencies: db/connection, lib/adminGrants (listVerifiedAdminEmails), lib/logger, knex
 */
import type { Knex } from 'knex';
import { db } from '../db/connection';
import { listVerifiedAdminEmails } from '../lib/adminGrants';
import { logger } from '../lib/logger';

export type AdminMailEvent = 'NEW_REQUEST' | 'REMINDER' | 'FIRST_APPROVAL' | 'RESULT';

export const ADMIN_MAIL_EVENTS: readonly AdminMailEvent[] = [
  'NEW_REQUEST',
  'REMINDER',
  'FIRST_APPROVAL',
  'RESULT',
];

export const GUARDED_EVENTS: readonly AdminMailEvent[] = [
  'NEW_REQUEST',
  'REMINDER',
  'FIRST_APPROVAL',
];

export class MailPreferenceError extends Error {
  readonly code = 'LAST_RECIPIENT' as const;
  constructor(message = 'At least one admin must keep receiving this mail') {
    super(message);
    this.name = 'MailPreferenceError';
  }
}

const norm = (email: string): string => email.toLowerCase().trim();

export async function getMailPreferences(email: string): Promise<Record<AdminMailEvent, boolean>> {
  const rows: Array<{ event: string; enabled: number | boolean }> = await db(
    'admin_mail_preferences',
  )
    .where({ email: norm(email) })
    .select('event', 'enabled');
  const result: Record<AdminMailEvent, boolean> = {
    NEW_REQUEST: true,
    REMINDER: true,
    FIRST_APPROVAL: true,
    RESULT: true,
  };
  for (const row of rows) {
    if ((ADMIN_MAIL_EVENTS as readonly string[]).includes(row.event)) {
      result[row.event as AdminMailEvent] = Boolean(row.enabled);
    }
  }
  return result;
}

/** Verified admins whose whitelist entry is not locked, lower-cased and de-duplicated. */
export async function allUnlockedAdmins(q: Knex | Knex.Transaction = db): Promise<string[]> {
  const admins = [...new Set((await listVerifiedAdminEmails()).map(norm))];
  if (admins.length === 0) return [];
  const locked = new Set(
    (await q('email_whitelist').whereNotNull('locked_at').pluck('email')).map((e: string) =>
      norm(e),
    ),
  );
  return admins.filter((a) => !locked.has(a));
}

async function recipients(
  event: AdminMailEvent,
  q: Knex | Knex.Transaction,
  lockRows = false,
): Promise<string[]> {
  const admins = await allUnlockedAdmins(q);
  if (admins.length === 0) return [];
  // A locking read sees the latest committed rows, not the transaction's older snapshot.
  const query = q('admin_mail_preferences')
    .where({ event, enabled: false })
    .whereIn('email', admins)
    .select('email');
  const off: Array<{ email: string }> = await (lockRows ? query.forUpdate() : query);
  const offSet = new Set(off.map((r) => r.email));
  return admins.filter((a) => !offSet.has(a));
}

/**
 * Who gets the mail for an event. For a guarded event an empty result falls back to all verified,
 * unlocked admins. `exclude` (e.g. the first approver) is removed before that fallback applies.
 */
export async function adminRecipientsFor(
  event: AdminMailEvent,
  opts: { exclude?: string } = {},
): Promise<string[]> {
  const skip = opts.exclude ? norm(opts.exclude) : null;
  const without = (list: string[]): string[] => list.filter((e) => e !== skip);
  const list = without(await recipients(event, db));
  if (list.length > 0 || !GUARDED_EVENTS.includes(event)) return list;
  const fallback = without(await allUnlockedAdmins());
  if (fallback.length === 0) {
    logger.warn(`[MailPrefs] No verified, unlocked admins to notify for ${event}`);
  } else {
    logger.warn(
      `[MailPrefs] No admin has ${event} switched on - falling back to all ${fallback.length} unlocked admin(s)`,
    );
  }
  return fallback;
}

export async function setMailPreference(
  email: string,
  event: AdminMailEvent,
  enabled: boolean,
): Promise<void> {
  const e = norm(email);
  await db.transaction(async (trx) => {
    const guarded = !enabled && GUARDED_EVENTS.includes(event);
    if (guarded) {
      // Serialisation point: every guarded change locks all grant rows until commit/rollback.
      await trx('admin_grants').select('email').forUpdate();
      const others = (await recipients(event, trx, true)).filter((r) => r !== e);
      if (others.length === 0) throw new MailPreferenceError();
    }
    await trx('admin_mail_preferences')
      .insert({ email: e, event, enabled })
      .onConflict(['email', 'event'])
      .merge();
  });
}

export async function deleteMailPreferences(email: string, trx?: Knex.Transaction): Promise<void> {
  await (trx ?? db)('admin_mail_preferences')
    .where({ email: norm(email) })
    .del();
}
