/**
 * admin-totp-reset-requests.service.ts – Four-eyes reset of a COLLEAGUE admin's
 * TOTP (table totp_reset_requests, migration 044).
 *
 * Admin A requests the reset for admin T. It happens only when a third admin B
 * approves: B is neither A nor T and belongs to a different site than A
 * (site = e-mail domain, lib/approvalState.siteOfEmail). The first decision
 * wins (conditional UPDATE on status = PENDING, checked by affected rows), so
 * the reset and the session revocation run exactly once. T has to be a verified
 * admin with TOTP at request and at approval time, and A has to still be an active admin at
 * approval (REQUESTER_NOT_ADMIN). Pending requests expire
 * after 7 days; A can cancel. The CLI `admin-cert.sh totp-reset` stays the last
 * resort.
 *
 * Dependencies: db/connection, totp.service, auth.service, audit.service,
 *               notification.service, lib/adminGrants, lib/approvalState
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import {
  adminsExcept,
  isVerifiedAdminEmail,
  isActiveAdminEmail,
  REQUESTER_NOT_ADMIN,
  REQUESTER_NOT_ADMIN_MESSAGE,
} from '../lib/adminGrants';
import { siteOfEmail } from '../lib/approvalState';
import { logger } from '../lib/logger';
import { revokeAllSessions } from './auth.service';
import { writeAuditLog } from './audit.service';
import { sendTotpResetRequestEmail } from './notification.service';
import { resetTotp } from './totp.service';

export type TotpResetStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
type MailEvent = 'requested' | 'approved' | 'rejected' | 'cancelled';
export const REQUEST_TTL_DAYS = 7;
const RECENT_DAYS = 14;

export class TotpResetRequestError extends Error {
  constructor(
    public code: string,
    message: string = code,
  ) {
    super(message);
  }
}

export interface TotpResetRequest {
  id: string;
  targetEmail: string;
  requestedBy: string;
  status: TotpResetStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  comment: string | null;
  createdAt: Date;
}

interface Row {
  id: string;
  target_email: string;
  requested_by: string;
  status: TotpResetStatus;
  decided_by: string | null;
  decided_at: Date | null;
  comment: string | null;
  created_at: Date;
}

const lower = (e: string): string => e.toLowerCase().trim();

function toApi(r: Row): TotpResetRequest {
  return {
    id: r.id,
    targetEmail: r.target_email,
    requestedBy: r.requested_by,
    status: r.status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    comment: r.comment,
    createdAt: r.created_at,
  };
}

function isDuplicateKey(err: unknown): boolean {
  return (err as { code?: string } | null)?.code === 'ER_DUP_ENTRY';
}

function audit(
  actor: string,
  operation: 'CREATE' | 'APPROVE' | 'REJECT' | 'DELETE',
  row: Pick<Row, 'id' | 'target_email' | 'requested_by'>,
  decision: string,
  ip: string,
  extra: Record<string, unknown> = {},
): Promise<void> {
  return writeAuditLog({
    userEmail: actor,
    resourceType: 'AUTH',
    resourceId: row.id,
    operation,
    diffJson: {
      action: 'totp_reset_request',
      decision,
      targetEmail: row.target_email,
      requestedBy: row.requested_by,
      ...extra,
    },
    ipAddress: ip,
  }).catch(() => {});
}

/** Fire-and-forget mail; a failing mail never undoes the decision. */
function mail(
  event: MailEvent,
  row: Row,
  to: Promise<string[]> | string[],
  decidedBy: string | null,
  comment: string | null,
): void {
  Promise.resolve(to)
    .then((list) =>
      sendTotpResetRequestEmail([...new Set(list.map(lower))], {
        event,
        targetEmail: row.target_email,
        requestedBy: row.requested_by,
        decidedBy,
        comment,
      }),
    )
    .catch((err) => logger.error({ err }, '[TotpResetRequest] notification mail failed'));
}

export interface CreateOptions {
  targetEmail: string;
  requestedBy: string;
  ip: string;
}

/**
 * Open a request to reset ANOTHER admin's TOTP.
 * @throws TotpResetRequestError USE_SELF_SERVICE / NOT_AN_ADMIN / TARGET_HAS_NO_TOTP / REQUEST_ALREADY_PENDING
 */
export async function createRequest(opts: CreateOptions): Promise<TotpResetRequest> {
  const target = lower(opts.targetEmail);
  const requester = lower(opts.requestedBy);
  if (target === requester) throw new TotpResetRequestError('USE_SELF_SERVICE');
  if (!(await isVerifiedAdminEmail(target))) throw new TotpResetRequestError('NOT_AN_ADMIN');
  const user = await db('users').where({ email: target }).first();
  if (!user || !user.totp_enabled) throw new TotpResetRequestError('TARGET_HAS_NO_TOTP');
  const id = uuidv4();
  try {
    await db('totp_reset_requests').insert({
      id,
      target_email: target,
      requested_by: requester,
      status: 'PENDING',
      created_at: new Date(),
    });
  } catch (err) {
    if (isDuplicateKey(err)) throw new TotpResetRequestError('REQUEST_ALREADY_PENDING');
    throw err;
  }
  const row: Row = await db('totp_reset_requests').where({ id }).first();
  await audit(requester, 'CREATE', row, 'request', opts.ip);
  mail(
    'requested',
    row,
    adminsExcept(requester).then((others) => [target, ...others]),
    null,
    null,
  );
  return toApi(row);
}

/** Every pending request plus the ones created in the last two weeks, newest first. */
export async function listRequests(now: Date = new Date()): Promise<TotpResetRequest[]> {
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
  const rows: Row[] = await db('totp_reset_requests')
    .where('status', 'PENDING')
    .orWhere('created_at', '>=', since)
    .orderBy('created_at', 'desc');
  return rows.map(toApi);
}

async function requirePending(id: string): Promise<Row> {
  const row: Row | undefined = await db('totp_reset_requests').where({ id }).first();
  if (!row) throw new TotpResetRequestError('NOT_FOUND');
  if (row.status !== 'PENDING') throw new TotpResetRequestError('NOT_PENDING');
  return row;
}

/**
 * Approve: the target's TOTP is reset and all of their sessions end.
 * @throws TotpResetRequestError NOT_FOUND / NOT_PENDING / NOT_ADMIN / SELF_APPROVE /
 *         TARGET_APPROVE / SAME_SITE / NOT_AN_ADMIN / REQUESTER_NOT_ADMIN
 */
export async function approveRequest(id: string, approver: string, ip: string): Promise<void> {
  const by = lower(approver);
  if (!(await isVerifiedAdminEmail(by))) throw new TotpResetRequestError('NOT_ADMIN');
  const row = await requirePending(id);
  if (by === lower(row.requested_by)) throw new TotpResetRequestError('SELF_APPROVE');
  if (by === lower(row.target_email)) throw new TotpResetRequestError('TARGET_APPROVE');
  const requesterSite = siteOfEmail(lower(row.requested_by));
  const approverSite = siteOfEmail(by);
  if (!requesterSite || !approverSite || requesterSite === approverSite) {
    throw new TotpResetRequestError('SAME_SITE');
  }
  if (!(await isVerifiedAdminEmail(row.target_email))) {
    throw new TotpResetRequestError('NOT_AN_ADMIN');
  }
  if (!(await isActiveAdminEmail(row.requested_by))) {
    throw new TotpResetRequestError(REQUESTER_NOT_ADMIN, REQUESTER_NOT_ADMIN_MESSAGE);
  }
  const user = await db('users')
    .where({ email: lower(row.target_email) })
    .first();
  if (!user) throw new TotpResetRequestError('TARGET_HAS_NO_TOTP');

  // First decision wins: only a still-PENDING row can be flipped.
  const won = await db('totp_reset_requests')
    .where({ id, status: 'PENDING' })
    .update({ status: 'APPROVED', decided_by: by, decided_at: new Date() });
  if (!won) throw new TotpResetRequestError('NOT_PENDING');
  try {
    await resetTotp(user.id as string);
  } catch (err) {
    await db('totp_reset_requests')
      .where({ id, status: 'APPROVED' })
      .update({ status: 'PENDING', decided_by: null, decided_at: null })
      .catch((revertErr) =>
        logger.error(
          { err: revertErr },
          '[TotpResetRequest] could not restore PENDING after failed reset',
        ),
      );
    throw err;
  }
  let sessionsRevoked = true;
  try {
    await revokeAllSessions(row.target_email);
  } catch (err) {
    sessionsRevoked = false;
    logger.error({ err }, '[TotpResetRequest] ending sessions failed after TOTP reset');
  }
  await audit(by, 'APPROVE', row, 'approve', ip);
  await writeAuditLog({
    userEmail: by,
    resourceType: 'AUTH',
    resourceId: row.id,
    operation: 'TOTP_SETUP',
    diffJson: {
      action: 'totp_reset',
      via: 'four_eyes_request',
      targetEmail: row.target_email,
      sessionsRevoked,
    },
    ipAddress: ip,
  }).catch(() => {});
  mail('approved', row, [row.requested_by, row.target_email], by, null);
}

/**
 * Reject a pending request (any admin except its requester, who cancels instead).
 * @throws TotpResetRequestError NOT_FOUND / NOT_PENDING / COMMENT_REQUIRED / USE_CANCEL / NOT_ADMIN
 */
export async function rejectRequest(
  id: string,
  rejector: string,
  comment: string,
  ip: string,
): Promise<void> {
  const by = lower(rejector);
  if (!(await isVerifiedAdminEmail(by))) throw new TotpResetRequestError('NOT_ADMIN');
  const clean = (comment || '').trim().slice(0, 1000);
  if (!clean) throw new TotpResetRequestError('COMMENT_REQUIRED');
  const row = await requirePending(id);
  if (by === lower(row.requested_by)) throw new TotpResetRequestError('USE_CANCEL');
  const won = await db('totp_reset_requests')
    .where({ id, status: 'PENDING' })
    .update({ status: 'REJECTED', decided_by: by, decided_at: new Date(), comment: clean });
  if (!won) throw new TotpResetRequestError('NOT_PENDING');
  await audit(by, 'REJECT', row, 'reject', ip, { comment: clean });
  mail('rejected', row, [row.requested_by, row.target_email], by, clean);
}

/**
 * The requester withdraws a pending request.
 * @throws TotpResetRequestError NOT_FOUND / NOT_PENDING / NOT_REQUESTER
 */
export async function cancelRequest(id: string, requester: string, ip: string): Promise<void> {
  const by = lower(requester);
  const row = await requirePending(id);
  if (by !== lower(row.requested_by)) throw new TotpResetRequestError('NOT_REQUESTER');
  const won = await db('totp_reset_requests')
    .where({ id, status: 'PENDING' })
    .update({ status: 'CANCELLED', decided_by: by, decided_at: new Date(), comment: 'cancelled' });
  if (!won) throw new TotpResetRequestError('NOT_PENDING');
  await audit(by, 'DELETE', row, 'cancel', ip);
  mail('cancelled', row, [row.requested_by, row.target_email], by, null);
}

/**
 * Cancel requests that waited longer than REQUEST_TTL_DAYS (daily scheduler step).
 * @returns number of requests expired
 */
export async function expireStaleRequests(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - REQUEST_TTL_DAYS * 86_400_000);
  const stale: Row[] = await db('totp_reset_requests')
    .where('status', 'PENDING')
    .andWhere('created_at', '<', cutoff);
  let expired = 0;
  for (const row of stale) {
    const won = await db('totp_reset_requests').where({ id: row.id, status: 'PENDING' }).update({
      status: 'CANCELLED',
      decided_by: 'system@scheduler',
      decided_at: now,
      comment: 'expired',
    });
    if (!won) continue;
    expired += 1;
    await audit('system@scheduler', 'DELETE', row, 'expire', 'system');
    mail('cancelled', row, [row.requested_by, row.target_email], 'system@scheduler', null);
  }
  return expired;
}
