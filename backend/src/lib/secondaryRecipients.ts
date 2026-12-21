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
    const rows: Array<{ secondary_email: string }> = await db('admin_secondary_emails as s')
      .whereIn(
        's.email',
        original.map((a) => a.toLowerCase()),
      )
      .whereNotNull('s.verified_at')
      .whereExists(db('admin_grants as g').whereRaw('LOWER(g.email) = s.email').select(db.raw('1')))
      .whereExists(
        db('email_whitelist as w')
          .whereRaw('LOWER(w.email) = s.email')
          .whereNull('w.locked_at')
          .select(db.raw('1')),
      )
      .select('s.secondary_email');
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
    // Never log the error message: query errors can carry the recipient list as bindings.
    const code = (err as { code?: string } | null)?.code ?? 'unknown';
    logger.warn(`[SecondaryEmail] Lookup failed (${code}), sending to the original recipients`);
    return original;
  }
}
