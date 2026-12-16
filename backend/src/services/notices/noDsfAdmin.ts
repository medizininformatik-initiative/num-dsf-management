/**
 * noDsfAdmin.ts – notice when the organization of an instance has no contact
 * of type DSF_ADMIN (the DSF mails then reach nobody).
 * Dependencies: db/connection, ./types
 */
import { db } from '../../db/connection';
import type { Notice } from './types';

export async function noDsfAdminNotices(instanceId: string): Promise<Notice[]> {
  const org = await db('organizations').where({ instance_id: instanceId }).first('identifier');
  if (!org) return [];
  const contacts: Array<{ types: unknown }> = await db('contacts')
    .where({ organization_id: org.identifier })
    .select('types');
  const hasAdmin = contacts.some((c) => {
    let types: unknown = c.types;
    if (typeof types === 'string') {
      try {
        types = JSON.parse(types);
      } catch {
        return false;
      }
    }
    return Array.isArray(types) && types.includes('DSF_ADMIN');
  });
  if (hasAdmin) return [];
  return [
    {
      key: `no-dsf-admin:${org.identifier}`,
      kind: 'STATE',
      type: 'NO_DSF_ADMIN',
      severity: 'IMPORTANT',
      params: {},
      // No deep link to the contacts card exists in the frontend: open the canvas.
      link: '/app',
    },
  ];
}
