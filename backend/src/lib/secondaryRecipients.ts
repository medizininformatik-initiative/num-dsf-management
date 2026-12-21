/**
 * secondaryRecipients.ts – adds an admin's verified second e-mail address to a mail's recipients.
 * For every recipient that is an admin primary address with a verified secondary, the secondary
 * is appended (lower-case compare, de-duplicated). An unverified secondary never appears here.
 * A failing lookup never blocks a mail: the original list is returned unchanged.
 * Dependencies: db/connection, lib/logger
 */
import { db } from '../db/connection';
import { logger } from './logger';

function toList(to: string | string[]): string[] {
  const parts = Array.isArray(to) ? to : to.split(',');
  return parts.map((a) => a.trim()).filter((a) => a !== '');
}

export async function withSecondaryAddresses(to: string | string[]): Promise<string[]> {
  const original = toList(to);
  if (original.length === 0) return original;
  try {
    const rows: Array<{ secondary_email: string }> = await db('admin_secondary_emails')
      .whereIn(
        'email',
        original.map((a) => a.toLowerCase()),
      )
      .whereNotNull('verified_at')
      .select('secondary_email');
    const seen = new Set(original.map((a) => a.toLowerCase()));
    const result = [...original];
    for (const { secondary_email } of rows) {
      const key = secondary_email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(secondary_email);
    }
    return result;
  } catch (err) {
    logger.warn(
      `[SecondaryEmail] Lookup failed, sending to the original recipients: ${err instanceof Error ? err.message : 'unknown error'}`,
    );
    return original;
  }
}
