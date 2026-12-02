/**
 * approval-contacts.service.ts – Current contact e-mails per instance for the admin approval
 * review. Snapshots deliberately omit contact e-mails (data minimisation), so the review
 * loads them live. Advisory: a failed lookup yields an empty map and never fails the list.
 * E-mails are never logged.
 * Dependencies: db/connection, lib/logger
 */
import { db } from '../db/connection';
import { logger } from '../lib/logger';

/** instance_id -> { contactId -> current e-mail } in one query. */
export async function getContactEmailsForInstances(
  instanceIds: string[],
): Promise<Map<string, Record<string, string>>> {
  const result = new Map<string, Record<string, string>>();
  const ids = [...new Set(instanceIds)];
  if (ids.length === 0) return result;
  try {
    const rows: Array<{ instance_id: string; id: string; email: string }> = await db('contacts')
      .join('organizations', 'organizations.identifier', 'contacts.organization_id')
      .whereIn('organizations.instance_id', ids)
      .select(
        'organizations.instance_id as instance_id',
        'contacts.id as id',
        'contacts.email as email',
      );
    for (const r of rows) {
      const perInstance = result.get(r.instance_id) ?? {};
      perInstance[r.id] = r.email;
      result.set(r.instance_id, perInstance);
    }
    return result;
  } catch (err) {
    logger.error({ err }, '[ApprovalContacts] contact e-mail lookup failed');
    return new Map();
  }
}
