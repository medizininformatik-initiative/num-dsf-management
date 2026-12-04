/**
 * admin-pending-counts.service.ts – How many open four-eyes items the signed-in
 * admin can act on (sidebar badges). A request counts only when it was not
 * requested by the admin, does not concern them, and was not requested from
 * their own site; approvals also drop what the admin signed or what their site
 * already approved. An admin without a site (system identity) sees zeros.
 * Dependencies: db/connection, lib/approvalState (siteOfEmail)
 */
import { db } from '../db/connection';
import { siteOfEmail } from '../lib/approvalState';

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
  requested_by: string;
  target_email?: string;
}

const lower = (s: string): string => s.toLowerCase().trim();

async function pendingRequests(table: string, withTarget: boolean): Promise<Requested[]> {
  const cols = withTarget ? ['requested_by', 'target_email'] : ['requested_by'];
  return db(table).where({ status: 'PENDING' }).select(cols);
}

async function countApprovals(me: string, mySite: string): Promise<number> {
  const rows: Array<{ id: string; owner: string | null }> = await db('approval_requests as ar')
    .join('instances as i', 'i.id', 'ar.instance_id')
    .leftJoin('users as u', 'u.id', 'i.user_id')
    .where('ar.status', 'PENDING')
    .whereNull('i.removed_at')
    .select('ar.id as id', 'u.email as owner');
  const open = rows.filter((r) => !r.owner || lower(r.owner) !== me);
  if (open.length === 0) return 0;
  const sigs: Array<{
    approval_request_id: string;
    admin_email: string;
    admin_site: string;
    decision: string;
  }> = await db('approval_signatures')
    .whereIn(
      'approval_request_id',
      open.map((r) => r.id),
    )
    .select('approval_request_id', 'admin_email', 'admin_site', 'decision');
  const blocked = new Set<string>();
  for (const s of sigs) {
    const mine = lower(s.admin_email) === me;
    const siteApproved = s.decision === 'APPROVE' && lower(s.admin_site) === mySite;
    if (mine || siteApproved) blocked.add(s.approval_request_id);
  }
  return open.filter((r) => !blocked.has(r.id)).length;
}

function countRequests(rows: Requested[], me: string, mySite: string): number {
  return rows.filter(
    (r) =>
      lower(r.requested_by) !== me &&
      (r.target_email === undefined || lower(r.target_email) !== me) &&
      siteOfEmail(lower(r.requested_by)) !== mySite,
  ).length;
}

export async function getPendingCounts(adminEmail: string): Promise<PendingCounts> {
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
  if (mySite === '') return zero;

  const [approvals, promotions, certs, totp, removalRows, restores] = await Promise.all([
    countApprovals(me, mySite),
    pendingRequests('admin_promotion_requests', true),
    pendingRequests('admin_cert_requests', true),
    pendingRequests('totp_reset_requests', true),
    db('instance_removal_requests as r')
      .join('instances as i', 'i.id', 'r.instance_id')
      .leftJoin('users as u', 'u.id', 'i.user_id')
      .where('r.status', 'PENDING')
      .select('r.requested_by as requested_by', 'u.email as owner') as Promise<
      Array<{ requested_by: string; owner: string | null }>
    >,
    pendingRequests('bundle_restore_requests', false),
  ]);

  const siteRemovals = countRequests(
    removalRows.filter((r) => !r.owner || lower(r.owner) !== me),
    me,
    mySite,
  );
  const result: PendingCounts = {
    approvals,
    promotions: countRequests(promotions, me, mySite),
    certRequests: countRequests(certs, me, mySite),
    totpResets: countRequests(totp, me, mySite),
    siteRemovals,
    bundleRestores: countRequests(restores, me, mySite),
    total: 0,
  };
  result.total =
    result.approvals +
    result.promotions +
    result.certRequests +
    result.totpResets +
    result.siteRemovals +
    result.bundleRestores;
  return result;
}
