/**
 * admin-pending-counts.service.ts – How many open four-eyes items the signed-in
 * admin can act on (sidebar badges). A request counts only when it was not
 * requested by the admin, does not concern them, and was not requested from
 * their own site; approvals also drop what the admin signed or what their site
 * already approved. An admin without a site (system identity) sees zeros.
 * A signature of an account that is no active admin does not count.
 * Dependencies: db/connection, lib/approvalState (siteOfEmail), approval.service
 *               (countingSignatures)
 */
import { db } from '../db/connection';
import { siteOfEmail } from '../lib/approvalState';
import { countingSignatures } from './approval.service';

export interface PendingCounts {
  approvals: number;
  promotions: number;
  certRequests: number;
  totpResets: number;
  siteRemovals: number;
  bundleRestores: number;
  total: number;
}

interface Requested {
  id: string;
  requested_by: string;
  target_email?: string;
}

const lower = (s: string): string => s.toLowerCase().trim();

async function pendingRequests(table: string, withTarget: boolean): Promise<Requested[]> {
  const cols = withTarget ? ['id', 'requested_by', 'target_email'] : ['id', 'requested_by'];
  return db(table).where({ status: 'PENDING' }).select(cols);
}

async function openApprovals(me: string, mySite: string): Promise<string[]> {
  const rows: Array<{ id: string; owner: string | null }> = await db('approval_requests as ar')
    .join('instances as i', 'i.id', 'ar.instance_id')
    .leftJoin('users as u', 'u.id', 'i.user_id')
    .where('ar.status', 'PENDING')
    .whereNull('i.removed_at')
    .select('ar.id as id', 'u.email as owner');
  const open = rows.filter((r) => !r.owner || lower(r.owner) !== me);
  if (open.length === 0) return [];
  const stored: Array<{
    approval_request_id: string;
    admin_email: string;
    admin_site: string;
    decision: 'APPROVE' | 'REJECT';
  }> = await db('approval_signatures')
    .whereIn(
      'approval_request_id',
      open.map((r) => r.id),
    )
    .select('approval_request_id', 'admin_email', 'admin_site', 'decision');
  const sigs = await countingSignatures(stored);
  const blocked = new Set<string>();
  for (const s of sigs) {
    const mine = lower(s.admin_email) === me;
    const siteApproved = s.decision === 'APPROVE' && lower(s.admin_site) === mySite;
    if (mine || siteApproved) blocked.add(s.approval_request_id);
  }
  return open.filter((r) => !blocked.has(r.id)).map((r) => r.id);
}

function openRequests(rows: Requested[], me: string, mySite: string): string[] {
  return rows
    .filter(
      (r) =>
        lower(r.requested_by) !== me &&
        (r.target_email === undefined || lower(r.target_email) !== me) &&
        siteOfEmail(lower(r.requested_by)) !== mySite,
    )
    .map((r) => r.id);
}

export interface PendingTasks {
  counts: PendingCounts;
  ids: string[];
}

export async function getPendingTasks(adminEmail: string): Promise<PendingTasks> {
  const me = lower(adminEmail);
  const mySite = siteOfEmail(me);
  const zero: PendingCounts = {
    approvals: 0,
    promotions: 0,
    certRequests: 0,
    totpResets: 0,
    siteRemovals: 0,
    bundleRestores: 0,
    total: 0,
  };
  if (mySite === '') return { counts: zero, ids: [] };

  const [approvals, promotions, certs, totp, removalRows, restores] = await Promise.all([
    openApprovals(me, mySite),
    pendingRequests('admin_promotion_requests', true),
    pendingRequests('admin_cert_requests', true),
    pendingRequests('totp_reset_requests', true),
    db('instance_removal_requests as r')
      .join('instances as i', 'i.id', 'r.instance_id')
      .leftJoin('users as u', 'u.id', 'i.user_id')
      .where('r.status', 'PENDING')
      .select('r.id as id', 'r.requested_by as requested_by', 'u.email as owner') as Promise<
      Array<{ id: string; requested_by: string; owner: string | null }>
    >,
    pendingRequests('bundle_restore_requests', false),
  ]);

  const lists = {
    approvals,
    promotions: openRequests(promotions, me, mySite),
    certRequests: openRequests(certs, me, mySite),
    totpResets: openRequests(totp, me, mySite),
    siteRemovals: openRequests(
      removalRows.filter((r) => !r.owner || lower(r.owner) !== me),
      me,
      mySite,
    ),
    bundleRestores: openRequests(restores, me, mySite),
  };
  const ids = Object.values(lists).flat().sort();
  const counts: PendingCounts = {
    approvals: lists.approvals.length,
    promotions: lists.promotions.length,
    certRequests: lists.certRequests.length,
    totpResets: lists.totpResets.length,
    siteRemovals: lists.siteRemovals.length,
    bundleRestores: lists.bundleRestores.length,
    total: ids.length,
  };
  return { counts, ids };
}

export async function getPendingCounts(adminEmail: string): Promise<PendingCounts> {
  return (await getPendingTasks(adminEmail)).counts;
}
