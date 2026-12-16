/**
 * adminPending.ts – notice for an IMI admin with open four-eyes tasks. The key
 * hashes the ids of the open tasks, so a new task shows the notice again.
 * Dependencies: crypto, admin-pending-counts.service, ./types
 */
import crypto from 'crypto';
import { getPendingTasks } from '../admin-pending-counts.service';
import type { Notice } from './types';

export async function adminPendingNotices(email: string): Promise<Notice[]> {
  const { counts, ids } = await getPendingTasks(email);
  if (counts.total === 0) return [];
  const hash = crypto.createHash('sha256').update(ids.join(',')).digest('hex').slice(0, 16);
  // Same destinations as the sidebar; the page with the most open tasks wins,
  // ties go to the first entry.
  const targets: Array<{ link: string; n: number }> = [
    { link: '/app/admin', n: counts.approvals + counts.siteRemovals },
    { link: '/app/admin/promotions', n: counts.promotions },
    { link: '/app/admin/users', n: counts.certRequests + counts.totpResets },
    { link: '/app/admin/bundle-versions', n: counts.bundleRestores },
  ];
  const best = targets.reduce((a, b) => (b.n > a.n ? b : a));
  return [
    {
      key: `admin-pending:${hash}`,
      kind: 'STATE',
      type: 'ADMIN_PENDING',
      severity: 'IMPORTANT',
      params: {
        approvals: counts.approvals,
        promotions: counts.promotions,
        certRequests: counts.certRequests,
        totpResets: counts.totpResets,
        siteRemovals: counts.siteRemovals,
        bundleRestores: counts.bundleRestores,
        total: counts.total,
      },
      link: best.link,
    },
  ];
}
