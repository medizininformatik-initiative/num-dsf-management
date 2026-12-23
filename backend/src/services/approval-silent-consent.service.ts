/**
 * approval-silent-consent.service.ts – Daily job that promotes approval
 * requests with exactly one APPROVE signature older than the silent-consent
 * window (default 7 days, configurable via APPROVAL_SILENT_CONSENT_DAYS) to
 * APPROVED. Implements "Schweigen als Zustimmung". A request submitted by an admin
 * is never promoted by silence. Only signatures of active admins count; a request
 * with counting approvals from two different sites is promoted as well. A promotion deletes the
 * stored APPROVE signatures that did not count.
 *
 * Dependencies: db/connection, audit.service, approval-reminder.service,
 * approval.service, bundle-versions.service (dynamic), login-certificate-sync.service,
 * lib/approvalState, lib/logger
 */
import { db } from '../db/connection';
import { writeAuditLog } from './audit.service';
import { notifySiteOnApproval } from './approval-reminder.service';
import { countingSignatures, dropUncountedApprovals } from './approval.service';
import { syncLoginCertificatesAfterApproval } from './login-certificate-sync.service';
import { deriveStatus, ApprovalSig } from '../lib/approvalState';
import { logger } from '../lib/logger';

// Clamp to ≥1 day so a 0/negative env value cannot promote a fresh single
// APPROVE on the nightly sweep (mirrors approval.service.ts). Non-numeric
// input falls back to the 7-day default.
const SILENT_CONSENT_DAYS = Math.max(
  1,
  parseInt(process.env.APPROVAL_SILENT_CONSENT_DAYS || '7', 10) || 7,
);

interface Promotion {
  resolvedBy: string;
  silentConsent: boolean;
  firstApprover: string;
  firstApprovedAt: string;
}

/**
 * Decide one request in a short transaction: lock the row, re-check that it is still PENDING,
 * read the signatures that count and promote it if the rules are met.
 */
async function promote(requestId: string, now: Date): Promise<Promotion | null> {
  return db.transaction(async (trx) => {
    // Without the multi-KB snapshot_json column.
    const request = await trx('approval_requests')
      .where({ id: requestId })
      .forUpdate()
      .first('status', 'submitted_by_admin');
    if (request?.status !== 'PENDING') return null;
    const stored: ApprovalSig[] = await trx('approval_signatures')
      .where({ approval_request_id: requestId })
      .orderBy('signed_at', 'asc');
    const sigs = await countingSignatures(stored, trx);
    const status = deriveStatus(sigs, now, SILENT_CONSENT_DAYS, !request.submitted_by_admin);
    if (status !== 'APPROVED') return null;
    const approves = sigs.filter((s) => s.decision === 'APPROVE');
    const silentConsent = new Set(approves.map((s) => s.admin_site)).size < 2;
    const resolvedBy = silentConsent
      ? 'SYSTEM:silent-consent'
      : approves[approves.length - 1].admin_email;
    await trx('approval_requests')
      .where({ id: requestId })
      .update({ status: 'APPROVED', resolved_at: now, resolved_by: resolvedBy });
    await dropUncountedApprovals(trx, requestId, stored, sigs);
    return {
      resolvedBy,
      silentConsent,
      firstApprover: approves[0].admin_email,
      firstApprovedAt: new Date(approves[0].signed_at).toISOString(),
    };
  });
}

export async function runSilentConsentSweep(now: Date = new Date()): Promise<number> {
  // A removed site's request is never promoted.
  const pending = await db('approval_requests as r')
    .join('instances as i', 'i.id', 'r.instance_id')
    .whereNull('i.removed_at')
    .where('r.status', 'PENDING')
    .select('r.id as id', 'r.instance_id as instance_id');

  let promoted = 0;
  for (const r of pending) {
    const promotion = await promote(r.id, now);
    if (!promotion) continue;
    await writeAuditLog({
      userEmail: promotion.resolvedBy,
      instanceId: r.instance_id,
      resourceType: 'APPROVAL',
      resourceId: r.id,
      operation: 'APPROVE',
      diffJson: {
        silentConsent: promotion.silentConsent,
        firstApprover: promotion.firstApprover,
        firstApprovedAt: promotion.firstApprovedAt,
      },
    });

    // Mirror approveRequest's post-commit hook: persist a signed bundle
    // snapshot so silent-consent approvals also get a bundle_versions row
    // (otherwise flushPendingNotifications degrades to the legacy mail).
    // Failure must not abort the sweep — the promotion is already committed.
    try {
      const { createSnapshot } = await import('./bundle-versions.service');
      await createSnapshot({
        triggeredBy: 'APPROVAL',
        triggeredByEmail: promotion.resolvedBy,
        approvalRequestId: r.id,
        notes: `auto-snapshot after silent-consent approval ${r.id}`,
      });
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : 'unknown', requestId: r.id },
        'bundle snapshot after silent-consent promotion failed',
      );
    }
    await syncLoginCertificatesAfterApproval(r.id);

    // notifySiteOnApproval signature: (requestId, instanceId, status, comment, resolvedBy)
    notifySiteOnApproval(r.id, r.instance_id, 'APPROVED', null, promotion.resolvedBy).catch(
      () => {},
    );
    promoted++;
  }
  return promoted;
}
