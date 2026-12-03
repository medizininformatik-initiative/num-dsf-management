/**
 * admin-mail-preferences.service.ts – per-admin opt-outs for the approval mails.
 * A missing row means enabled. Switching off NEW_REQUEST, REMINDER or FIRST_APPROVAL is refused
 * when that would leave no verified admin to receive the event (serialised by row locks on
 * admin_grants, held until the transaction ends).
 * Dependencies: db/connection, lib/adminGrants (listVerifiedAdminEmails), knex
 */
import type { Knex } from 'knex';
import { db } from '../db/connection';
import { listVerifiedAdminEmails } from '../lib/adminGrants';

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

async function recipients(
  event: AdminMailEvent,
  q: Knex | Knex.Transaction,
  lockRows = false,
): Promise<string[]> {
  const admins = [...new Set((await listVerifiedAdminEmails()).map(norm))];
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

export async function adminRecipientsFor(event: AdminMailEvent): Promise<string[]> {
  return recipients(event, db);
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
