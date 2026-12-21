/**
 * secondaryRecipients.ts – adds an admin's verified second e-mail address to a mail's recipients.
 * For every recipient that is a current admin (admin grant and a non-locked whitelist entry) with a
 * verified secondary, the secondary is appended (lower-case compare, de-duplicated). An unverified
 * secondary, or one left over from a demoted or removed admin, never appears here.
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
    // Only column-vs-literal comparisons: tables of older databases carry different collations,
    // and a column-vs-column JOIN would fail there (ER_CANT_AGGREGATE_2COLLATIONS).
    const keys = original.map((a) => a.toLowerCase());
    const rows: Array<{ email: string; secondary_email: string }> = await db(
      'admin_secondary_emails',
    )
      .whereIn('email', keys)
      .whereNotNull('verified_at')
      .select('email', 'secondary_email');
    if (rows.length === 0) return original;
    const owners = rows.map((r) => r.email.toLowerCase());
    const marks = owners.map(() => '?').join(',');
    const granted: string[] = await db('admin_grants')
      .whereRaw(`LOWER(email) IN (${marks})`, owners)
      .pluck('email');
    const unlocked: string[] = await db('email_whitelist')
      .whereRaw(`LOWER(email) IN (${marks})`, owners)
      .whereNull('locked_at')
      .pluck('email');
    const isGranted = new Set(granted.map((e) => e.toLowerCase()));
    const isUnlocked = new Set(unlocked.map((e) => e.toLowerCase()));
    const admins = rows.filter((r) => {
      const owner = r.email.toLowerCase();
      return isGranted.has(owner) && isUnlocked.has(owner);
    });
    const seen = new Set(original.map((a) => a.toLowerCase()));
    const result = [...original];
    for (const { secondary_email } of admins) {
      const key = secondary_email.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(secondary_email);
    }
    return result;
  } catch (err) {
    // Never log the error message: query errors can carry the recipient list as bindings.
    const code = (err as { code?: string } | null)?.code ?? 'unknown';
    logger.warn(`[SecondaryEmail] Lookup failed (${code}), sending to the original recipients`);
    return original;
  }
}
