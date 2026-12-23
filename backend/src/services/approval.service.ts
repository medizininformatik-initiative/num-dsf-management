/**
 * approval.service.ts – Approval workflow state machine
 * Status transitions: DRAFT → PENDING (submit), PENDING → APPROVED|REJECTED (operator),
 * PENDING → WITHDRAWN (the site takes its own request back)
 * Dependencies: db/connection, audit.service, approval-reminder.service, fhir.service
 *               (loadMembers), approved-snapshot.service (types), lib/approvalState,
 *               login-certificate-sync.service, lib/approvedIps, lib/snapshotCompare,
 *               lib/certDescribe, lib/adminGrants
 *
 * Only the APPROVE signature of an active admin (verified, whitelisted, not locked) counts.
 */
import crypto from 'crypto';
import { Knex } from 'knex';
import { db } from '../db/connection';
import { writeAuditLog } from './audit.service';
import { v4 as uuidv4 } from 'uuid';
import {
  notifyImiOnSubmit,
  notifySiteOnApproval,
  notifyImiOnFirstApproval,
} from './approval-reminder.service';
import { siteOfEmail, validateApproval, deriveStatus, ApprovalSig } from '../lib/approvalState';
import { dsfThumbprint, loadMembers } from './fhir.service';
import { extractApprovedIps } from '../lib/approvedIps';
import { snapshotsDiffer } from '../lib/snapshotCompare';
import { describeCertificate } from '../lib/certDescribe';
import { allowListEligibility, type AllowListIneligibleReason } from '../lib/certOv';
import { CertRuleError } from '../lib/certRuleError';
import {
  approvedPublishedThumbprints,
  isApprovedPublished,
} from './approved-cert-publication.service';
import { syncLoginCertificatesAfterApproval } from './login-certificate-sync.service';
import {
  allowListSection,
  parseSnapshot,
  type AllowListSection,
} from './approved-snapshot.service';
import { errCode } from '../lib/errMessage';
import { activeAdminEmails, isActiveAdminEmail } from '../lib/adminGrants';
import { logger } from '../lib/logger';
import type { OrganizationRow, EndpointRow, EndpointIpRow } from '../types/rows';

// Clamp to ≥1 day. A 0 or negative value would make deriveStatus's silent-
// consent check (ageMs >= days * DAY_MS) true for a brand-new single APPROVE,
// promoting it immediately and collapsing the 4-eyes rule. Non-numeric input
// falls back to the 7-day default.
const SILENT_CONSENT_DAYS = Math.max(
  1,
  parseInt(process.env.APPROVAL_SILENT_CONSENT_DAYS || '7', 10) || 7,
);

/** SHA-256 over the site-editable fields the snapshot does not store itself. */
function editableFieldsDigest(
  orgEmail: string,
  contacts: Array<{
    id: string;
    email: string | null;
    address_line: string | null;
    postal_code: string | null;
  }>,
): string {
  const sorted = [...contacts]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((c) => [c.id, c.email ?? null, c.address_line ?? null, c.postal_code ?? null]);
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([orgEmail ?? null, sorted]))
    .digest('hex');
}

async function buildSnapshot(instanceId: string, trx: Knex | Knex.Transaction = db) {
  const org: OrganizationRow | undefined = await trx('organizations')
    .where({ instance_id: instanceId })
    .first();
  if (!org) return null;
  const contacts = await trx('contacts')
    .where({ organization_id: org.identifier })
    .select('id', 'types', 'name', 'email_validated', 'phone', 'city', 'country_code');
  const endpoints: EndpointRow[] = await trx('endpoints').where({
    organization_id: org.identifier,
  });
  const ips: EndpointIpRow[] = await trx('endpoint_ips').whereIn(
    'endpoint_id',
    endpoints.map((e) => e.identifier),
  );
  const certRows: Array<{
    id: string;
    subject: string;
    thumbprint: string;
    valid_until: Date | string | null;
    pem: string;
    publish_in_allowlist: number | boolean;
    use_for_login: number | boolean;
  }> = await trx('certificates')
    .where({ organization_id: org.identifier })
    .select(
      'id',
      'subject',
      'thumbprint',
      'valid_until',
      'pem',
      'publish_in_allowlist',
      'use_for_login',
    );
  // Issuer / subject DN, DNS names and expiry are stored with the snapshot so a later request can
  // still be compared with a certificate whose row was deleted on renewal. Never the PEM itself.
  // The two purpose flags (migration 040) are part of the snapshot, so changing one is a change
  // that needs a new approval.
  const certificates = certRows.map(({ pem, ...cert }) => ({
    ...cert,
    publish_in_allowlist: !!cert.publish_in_allowlist,
    use_for_login: !!cert.use_for_login,
    // Derived from the PEM; lets the admin review mark certificates that are login-only.
    allowListIneligibleReason: allowListEligibility(pem).reason,
    ...describeCertificate(pem),
  }));
  // SHA-512 thumbprints of the certificates marked for login: the login sync reads these, the
  // allow list only publishes member.thumbprints (published certificates).
  const loginThumbprints = certRows.filter((c) => c.use_for_login).map((c) => dsfThumbprint(c));
  const memberships = await trx('memberships')
    .where({ organization_id: org.identifier })
    .whereNull('deleted_at');
  const { email: orgEmail, ...orgSafe } = org;
  // Contact e-mails and addresses and the organization e-mail are editable by the site but
  // are not stored in the snapshot (internal data minimisation); a digest keeps them
  // comparable for changedSinceApproval.
  const contactPrivate = await trx('contacts')
    .where({ organization_id: org.identifier })
    .select('id', 'email', 'address_line', 'postal_code');
  const editableDigest = editableFieldsDigest(orgEmail, contactPrivate);
  // What the allow list publishes for this site once the request is approved:
  // thumbprints only, never the certificate PEMs.
  const [member] = await loadMembers([{ identifier: org.identifier, name: org.name }], trx);
  const allowList: AllowListSection = {
    version: 1,
    active: !!org.active,
    member,
    loginThumbprints,
  };
  return {
    organization: orgSafe,
    contacts,
    endpoints: endpoints.map((ep) => ({
      ...ep,
      ipAddresses: ips.filter((ip) => ip.endpoint_id === ep.identifier),
    })),
    certificates,
    memberships,
    allowList,
    editableDigest,
    snapshotAt: new Date().toISOString(),
  };
}

/**
 * The first ineligible certificate (not OV, or personal) that the snapshot publishes and the last
 * approved request did not already publish (SHA-256 snapshot thumbprints or the SHA-512
 * allow-list thumbprints, case-insensitive): added or newly published in this request. Ineligible
 * certificates published before stay as they are (the operator only warns).
 */
async function newlyPublishedIneligible(
  trx: Knex | Knex.Transaction,
  instanceId: string,
  organizationId: string,
  certificates: Array<{
    id: string;
    subject: string;
    thumbprint: string;
    publish_in_allowlist: boolean;
    allowListIneligibleReason: AllowListIneligibleReason | null;
  }>,
): Promise<{ cert: (typeof certificates)[number]; reason: AllowListIneligibleReason } | null> {
  const candidates = certificates.filter(
    (c) => c.publish_in_allowlist && c.allowListIneligibleReason,
  );
  if (candidates.length === 0) return null;
  const approved = await approvedPublishedThumbprints(instanceId, trx);
  const pems: Array<{ thumbprint: string; pem: string }> = await trx('certificates')
    .where({ organization_id: organizationId })
    .whereIn(
      'thumbprint',
      candidates.map((c) => c.thumbprint),
    )
    .select('thumbprint', 'pem');
  const pemOf = new Map(pems.map((p) => [p.thumbprint, p.pem]));
  for (const cert of candidates) {
    const known = isApprovedPublished(approved, {
      thumbprint: cert.thumbprint,
      pem: pemOf.get(cert.thumbprint) ?? '',
    });
    if (!known && cert.allowListIneligibleReason) {
      return { cert, reason: cert.allowListIneligibleReason };
    }
  }
  return null;
}

/**
 * Snapshot the instance's data and open a PENDING approval request.
 * Side-effects: inserts an approval_requests row, writes a CREATE audit log,
 * and notifies IMI (non-blocking).
 * @throws APPROVAL_ALREADY_PENDING if a PENDING request already exists.
 * @throws ORGANIZATION_NOT_FOUND if the instance has no organization to snapshot.
 * @throws INSTANCE_REMOVED if two admins removed the site.
 * @throws NO_PUBLISHED_CERTIFICATE if the site has certificates but published none of them
 *   (DSF needs at least one thumbprint).
 * @throws NO_CERTIFICATE if an active site has not uploaded any certificate.
 * @throws CERT_NOT_OV / CERT_PERSONAL if an ineligible certificate is newly published.
 * @param submittedByAdmin whether an admin session submits (never for an org-scoped one); such a
 *   request needs two approvals and is not subject to silent consent.
 */
export async function submitApproval(
  instanceId: string,
  userEmail: string,
  ipAddress: string,
  submittedByAdmin: boolean,
) {
  return db.transaction(async (trx) => {
    // A removed site (migration 039) can never be approved again. The instance row is locked
    // so a removal that is being confirmed (it locks the same row) cannot slip between this
    // check and the insert of the request.
    const instance = await trx('instances')
      .where({ id: instanceId })
      .forUpdate()
      .first('id', 'removed_at');
    if (instance?.removed_at) throw new Error('INSTANCE_REMOVED');
    const pending = await trx('approval_requests')
      .where({ instance_id: instanceId, status: 'PENDING' })
      .forUpdate()
      .first();
    if (pending) throw new Error('APPROVAL_ALREADY_PENDING');
    const snapshot = await buildSnapshot(instanceId, trx);
    if (!snapshot) throw new Error('ORGANIZATION_NOT_FOUND');
    // DSF needs one published thumbprint, and the portal wants the certificate itself (expiry
    // etc.), not just a thumbprint taken over from an import: an active site must upload one.
    if (snapshot.organization.active && snapshot.certificates.length === 0) {
      throw new Error('NO_CERTIFICATE');
    }
    // Certificates exist, but none is published.
    if (
      snapshot.organization.active &&
      snapshot.certificates.length > 0 &&
      !snapshot.certificates.some((c) => c.publish_in_allowlist)
    ) {
      throw new Error('NO_PUBLISHED_CERTIFICATE');
    }
    const ineligible = await newlyPublishedIneligible(
      trx,
      instanceId,
      snapshot.organization.identifier,
      snapshot.certificates,
    );
    if (ineligible) {
      throw new CertRuleError(ineligible.reason, 'submit', {
        certificateId: ineligible.cert.id,
        subject: ineligible.cert.subject,
      });
    }
    const id = uuidv4();
    const now = new Date();
    await trx('approval_requests').insert({
      id,
      instance_id: instanceId,
      status: 'PENDING',
      created_at: now,
      submitted_at: now,
      submitted_by: userEmail,
      submitted_by_admin: submittedByAdmin,
      snapshot_json: JSON.stringify(snapshot),
    });
    await writeAuditLog({
      userEmail,
      instanceId,
      resourceType: 'APPROVAL',
      resourceId: id,
      operation: 'CREATE',
      ipAddress,
    });
    // Notify IMI (non-blocking, outside transaction scope)
    const org = snapshot.organization;
    notifyImiOnSubmit(
      id,
      instanceId,
      org.identifier || instanceId,
      org.name || 'Unknown',
      userEmail,
    ).catch((err) => logger.error({ err }, '[ApprovalNotify] notifyImiOnSubmit failed'));
    return trx('approval_requests').where({ id }).first();
  });
}

/**
 * Take the instance's PENDING request back. The row is locked and the status
 * flipped in one transaction, so a concurrent admin decision either wins (the
 * request is no longer PENDING here: NOT_PENDING) or loses cleanly (approve /
 * reject then see REQUEST_FINALIZED). Signatures already collected stay on the
 * row but never count again: every decision path only acts on PENDING requests.
 * Side-effects: sets status WITHDRAWN, writes a WITHDRAW audit log.
 * @throws NOT_PENDING if the instance has no PENDING request.
 */
export async function withdrawApproval(instanceId: string, userEmail: string, ipAddress: string) {
  const requestId = await db.transaction(async (trx) => {
    const pending = await trx('approval_requests')
      .where({ instance_id: instanceId, status: 'PENDING' })
      .forUpdate()
      .first();
    if (!pending) throw new Error('NOT_PENDING');
    const updated = await trx('approval_requests')
      .where({ id: pending.id, status: 'PENDING' })
      .update({ status: 'WITHDRAWN', resolved_at: new Date(), resolved_by: userEmail });
    if (updated !== 1) throw new Error('NOT_PENDING');
    return pending.id as string;
  });
  await writeAuditLog({
    userEmail,
    instanceId,
    resourceType: 'APPROVAL',
    resourceId: requestId,
    operation: 'WITHDRAW',
    ipAddress,
  });
  return db('approval_requests').where({ id: requestId }).first();
}

/**
 * Whether the current data differs from the latest APPROVED snapshot of the instance;
 * null when there is no approved snapshot, no organization, or the stored one is unreadable.
 */
async function changedSinceLastApproval(instanceId: string): Promise<boolean | null> {
  const approved = await db('approval_requests')
    .where({ instance_id: instanceId, status: 'APPROVED' })
    .orderByRaw('COALESCE(resolved_at, created_at) DESC')
    .first('snapshot_json');
  if (!approved) return null;
  const current = await buildSnapshot(instanceId, db);
  if (!current) return null;
  return snapshotsDiffer(current, approved.snapshot_json);
}

/**
 * The signatures that count: REJECTs always, APPROVEs only of signers that are active admins
 * now. Pass the transaction to read inside it.
 */
export async function countingSignatures<T extends Pick<ApprovalSig, 'admin_email' | 'decision'>>(
  sigs: T[],
  conn: Knex = db,
): Promise<T[]> {
  const active = await activeAdminEmails(
    sigs.filter((s) => s.decision === 'APPROVE').map((s) => s.admin_email),
    conn,
  );
  return sigs.filter(
    (s) => s.decision !== 'APPROVE' || active.has(s.admin_email.toLowerCase().trim()),
  );
}

/**
 * A request turning APPROVED keeps only the APPROVEs that counted: the login sync later derives
 * four eyes from the stored rows. Call in the transaction that sets the status.
 */
export async function dropUncountedApprovals(
  trx: Knex.Transaction,
  requestId: string,
  stored: ApprovalSig[],
  counting: ApprovalSig[],
): Promise<void> {
  const stale = stored.filter((s) => s.decision === 'APPROVE' && !counting.includes(s));
  if (stale.length === 0) return;
  await trx('approval_signatures')
    .where({ approval_request_id: requestId, decision: 'APPROVE' })
    .whereIn(
      'admin_email',
      stale.map((s) => s.admin_email),
    )
    .del();
}

/**
 * Latest request of an instance plus its four-eyes progress, so the site sees
 * how many of the two approvals it has and when silent consent would approve
 * it. Signer identities stay hidden; only counts and dates are exposed.
 */
export async function getApprovalStatus(instanceId: string) {
  const request = await db('approval_requests')
    .where({ instance_id: instanceId })
    .orderBy('created_at', 'desc')
    .first();
  if (!request) return null;
  const stored: ApprovalSig[] = await db('approval_signatures')
    .where({ approval_request_id: request.id })
    .select('admin_email', 'decision', 'signed_at');
  const sigs = await countingSignatures(stored);
  const approvals = sigs.filter((s) => s.decision === 'APPROVE');
  const firstApproval = approvals
    .map((s) => new Date(s.signed_at).getTime())
    .sort((a, b) => a - b)[0];
  const secondApprovalRequired = !!request.submitted_by_admin;
  const silentConsentAt =
    !secondApprovalRequired && request.status === 'PENDING' && firstApproval !== undefined
      ? new Date(firstApproval + SILENT_CONSENT_DAYS * 86400_000).toISOString()
      : null;
  // Who submitted it: the column; for older rows the CREATE audit entry of the request
  // (best effort; the audit write is failure-tolerant, so it may be missing).
  const submitted = request.submitted_by
    ? { user_email: request.submitted_by }
    : await db('audit_logs')
        .where({ resource_type: 'APPROVAL', resource_id: request.id, operation: 'CREATE' })
        .first('user_email');
  return {
    ...request,
    submitted_by: (submitted?.user_email as string | undefined) ?? null,
    submitted_by_admin: secondApprovalRequired,
    changedSinceApproval:
      request.status === 'PENDING' ? null : await changedSinceLastApproval(instanceId),
    fourEyes: {
      approvals: approvals.length,
      required: 2,
      silentConsentAt,
      secondApprovalRequired,
    },
  };
}

export async function getApprovalHistory(instanceId: string) {
  const rows = await db('approval_requests')
    .where({ instance_id: instanceId })
    .select(
      'id',
      'status',
      'created_at',
      'submitted_at',
      'resolved_at',
      'resolved_by',
      'comment',
      'snapshot_json',
    )
    .orderBy('created_at', 'desc')
    .limit(20);
  // Individual admin decisions (IMI operator addresses; sites may see who decided).
  const sigsByRequest = await getSignaturesForRequests(rows.map((r: { id: string }) => r.id));
  // The snapshot holds contacts and is large: only the IPs the diff badge needs go out.
  return rows.map(({ snapshot_json, ...row }: { snapshot_json: unknown; id: string }) => ({
    ...row,
    approved_ips: extractApprovedIps(snapshot_json),
    decisions: (sigsByRequest.get(row.id) ?? []).map((s) => ({
      admin_email: s.admin_email,
      decision: s.decision,
      signed_at: s.signed_at,
    })),
  }));
}

export async function getPendingApprovals() {
  return db('approval_requests').where({ status: 'PENDING' }).orderBy('submitted_at', 'asc');
}

/** Load approval signatures for many requests in one query, grouped by request id. */
export async function getSignaturesForRequests(
  requestIds: string[],
): Promise<Map<string, ApprovalSig[]>> {
  const map = new Map<string, ApprovalSig[]>();
  if (requestIds.length === 0) return map;
  const rows = (await db('approval_signatures')
    .whereIn('approval_request_id', requestIds)
    .orderBy('signed_at', 'asc')) as (ApprovalSig & { approval_request_id: string })[];
  for (const row of rows) {
    const list = map.get(row.approval_request_id);
    if (list) list.push(row);
    else map.set(row.approval_request_id, [row]);
  }
  return map;
}

/** getSignaturesForRequests without the APPROVEs that do not count. */
export async function getCountingSignaturesForRequests(
  requestIds: string[],
): Promise<Map<string, ApprovalSig[]>> {
  const all = await getSignaturesForRequests(requestIds);
  const counting = new Set(await countingSignatures([...all.values()].flat()));
  return new Map([...all].map(([id, sigs]) => [id, sigs.filter((s) => counting.has(s))]));
}

/**
 * Record an admin's APPROVE signature; promote to APPROVED once the four-eyes
 * (or silent-consent) rule is met. Side-effects: inserts a signature, may
 * update the request status, writes audit logs and triggers bundle/mail after
 * commit.
 * @throws INVALID_ADMIN_EMAIL if the approver's email maps to no site.
 * @throws REQUEST_NOT_FOUND / REQUEST_FINALIZED if the request is missing or already resolved.
 * @throws INSTANCE_REMOVED if the site was removed.
 * @throws APPROVER_NOT_ADMIN if the approver is not an active admin (any more).
 * @throws ALREADY_DECIDED if this admin already signed the request.
 */
export async function approveRequest(
  requestId: string,
  resolvedBy: string,
  ipAddress?: string,
): Promise<{ status: 'PENDING' | 'APPROVED'; reason?: string }> {
  const adminSite = siteOfEmail(resolvedBy);
  if (!adminSite) throw new Error('INVALID_ADMIN_EMAIL');

  // Keep the forUpdate transaction minimal: no re-SELECT of the signature we
  // just inserted, and no audit writes while the row lock is held —
  // writeAuditLog runs on the global pool, so a second connection inside the
  // transaction can starve under pool exhaustion. Audit, mails and the bundle
  // snapshot all run after commit.
  const result = await db.transaction(async (trx) => {
    // Lock the parent row so concurrent approves serialize.
    const request = await trx('approval_requests').where({ id: requestId }).forUpdate().first();
    if (!request) throw new Error('REQUEST_NOT_FOUND');
    if (request.status !== 'PENDING') throw new Error('REQUEST_FINALIZED');
    // A removed site is never approved, also when its removal left this request pending.
    const removedInstance = await trx('instances')
      .where({ id: request.instance_id })
      .whereNotNull('removed_at')
      .first('id');
    if (removedInstance) throw new Error('INSTANCE_REMOVED');
    // An active site whose snapshot publishes no thumbprint would drop out of the allow list
    // (requests submitted before the submit guard existed). Snapshots without an allowList
    // section (legacy) fall back to live data elsewhere and are not blocked.
    const section = allowListSection(parseSnapshot(request.snapshot_json));
    if (section?.active && section.member.thumbprints.length === 0) {
      throw new Error('APPROVAL_WITHOUT_THUMBPRINT');
    }

    // Read after the row lock: a lock or demotion of an account withdraws its signatures under
    // the same lock, so none can be added for it afterwards.
    if (!(await isActiveAdminEmail(resolvedBy, trx))) throw new Error('APPROVER_NOT_ADMIN');
    const stored = (await trx('approval_signatures').where({
      approval_request_id: requestId,
    })) as ApprovalSig[];
    const sigs = await countingSignatures(stored, trx);

    const validation = validateApproval(sigs, resolvedBy, adminSite);
    if (validation) throw new Error(validation);

    const newSig: ApprovalSig = {
      admin_email: resolvedBy,
      admin_site: adminSite,
      decision: 'APPROVE',
      signed_at: new Date(),
    };
    try {
      await trx('approval_signatures').insert({
        id: uuidv4(),
        approval_request_id: requestId,
        ...newSig,
        comment: null,
      });
    } catch (err: unknown) {
      if (errCode(err) === 'ER_DUP_ENTRY') throw new Error('ALREADY_DECIDED');
      throw err;
    }

    const silentConsent = !request.submitted_by_admin;
    const newStatus = deriveStatus(
      [...sigs, newSig],
      new Date(),
      SILENT_CONSENT_DAYS,
      silentConsent,
    );

    if (newStatus === 'APPROVED') {
      await trx('approval_requests').where({ id: requestId }).update({
        status: 'APPROVED',
        resolved_at: new Date(),
        resolved_by: resolvedBy,
      });
      await dropUncountedApprovals(trx, requestId, stored, sigs);
      return { status: 'APPROVED' as const, instanceId: request.instance_id as string };
    }

    return {
      status: 'PENDING' as const,
      reason: silentConsent ? 'AWAITING_SECOND_OR_SILENT_CONSENT' : 'AWAITING_SECOND_APPROVAL',
      instanceId: request.instance_id as string,
      silentConsent,
    };
  });

  // After commit: audit (failure-tolerant) and fire-and-forget notifications.
  if (result.status === 'APPROVED') {
    await writeAuditLog({
      userEmail: resolvedBy,
      instanceId: result.instanceId,
      resourceType: 'APPROVAL',
      resourceId: requestId,
      operation: 'APPROVE',
      ipAddress,
    });
    notifySiteOnApproval(requestId, result.instanceId, 'APPROVED', null, resolvedBy).catch(
      () => {},
    );
  } else {
    await writeAuditLog({
      userEmail: resolvedBy,
      instanceId: result.instanceId,
      resourceType: 'APPROVAL',
      resourceId: requestId,
      operation: 'APPROVE',
      ipAddress,
      diffJson: { firstApproval: true },
    });
    notifyImiOnFirstApproval(result.instanceId, resolvedBy, result.silentConsent).catch(() => {});
  }

  // Post-commit hook: snapshot the federation-wide bundle whenever an
  // approval just transitioned the world to APPROVED. The snapshot runs
  // OUTSIDE the transaction so generateFullBundle observes the freshly
  // committed status. Failure here must not undo the approval — the
  // approval is already on disk and audited.
  if (result.status === 'APPROVED') {
    try {
      const { createSnapshot } = await import('./bundle-versions.service');
      await createSnapshot({
        triggeredBy: 'APPROVAL',
        triggeredByEmail: resolvedBy,
        approvalRequestId: requestId,
        notes: `auto-snapshot after approval ${requestId}`,
      });
    } catch (err) {
      logger.error(
        { err: err instanceof Error ? err.message : 'unknown', requestId },
        'bundle snapshot after approval failed',
      );
    }
  }

  // The approved thumbprints may log in as the organization from now on.
  if (result.status === 'APPROVED') await syncLoginCertificatesAfterApproval(requestId);

  // instanceId is internal plumbing for the post-commit work — keep the
  // response shape unchanged for the route.
  return { status: result.status, ...('reason' in result ? { reason: result.reason } : {}) };
}

/**
 * Reject a PENDING request with a comment. Side-effects: inserts a REJECT
 * signature, sets status REJECTED, writes audit logs and notifies the site.
 * @throws INVALID_ADMIN_EMAIL if the rejecter's email maps to no site.
 * @throws REQUEST_NOT_FOUND / REQUEST_FINALIZED if the request is missing or already resolved.
 * @throws ALREADY_DECIDED if this admin already signed the request.
 */
export async function rejectRequest(
  requestId: string,
  resolvedBy: string,
  comment: string,
  ipAddress?: string,
): Promise<void> {
  const adminSite = siteOfEmail(resolvedBy);
  if (!adminSite) throw new Error('INVALID_ADMIN_EMAIL');

  // Mirror approveRequest's serialization: lock the parent row so a concurrent
  // approve (or the silent-consent sweep) cannot finalize the request between
  // our status check and the UPDATE. Without the lock, a reject could overwrite
  // an already-APPROVED request — after its signed bundle was published — to
  // REJECTED, leaving the state machine and bundle history inconsistent.
  const instanceId = await db.transaction(async (trx) => {
    const request = await trx('approval_requests').where({ id: requestId }).forUpdate().first();
    if (!request) throw new Error('REQUEST_NOT_FOUND');
    if (request.status !== 'PENDING') throw new Error('REQUEST_FINALIZED');

    try {
      await trx('approval_signatures').insert({
        id: uuidv4(),
        approval_request_id: requestId,
        admin_email: resolvedBy,
        admin_site: adminSite,
        decision: 'REJECT',
        signed_at: new Date(),
        comment,
      });
    } catch (err: unknown) {
      // UNIQUE(approval_request_id, admin_email): the same admin already signed
      // (e.g. approved then tried to reject). Map to a clean 409 instead of
      // letting the raw driver error escape as a 500 / unhandled rejection.
      if (errCode(err) === 'ER_DUP_ENTRY') throw new Error('ALREADY_DECIDED');
      throw err;
    }

    await trx('approval_requests').where({ id: requestId }).update({
      status: 'REJECTED',
      resolved_at: new Date(),
      resolved_by: resolvedBy,
      comment,
    });
    return request.instance_id as string;
  });

  // After commit: audit (non-blocking) and notify the site.
  await writeAuditLog({
    userEmail: resolvedBy,
    instanceId,
    resourceType: 'APPROVAL',
    resourceId: requestId,
    operation: 'REJECT',
    ipAddress,
    diffJson: { comment },
  });
  notifySiteOnApproval(requestId, instanceId, 'REJECTED', comment, resolvedBy).catch(() => {});
}
