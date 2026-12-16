/**
 * certUnapproved.ts – notice for own certificates (published and/or used for
 * login) whose SHA-512 thumbprint is not part of the latest approved snapshot.
 * NORMAL when a PENDING request already contains it, otherwise IMPORTANT.
 * Dependencies: db/connection, lib/certFingerprint, approved-snapshot.service, ./types
 */
import { db } from '../../db/connection';
import { sha512FingerprintFromPem } from '../../lib/certFingerprint';
import {
  allowListSection,
  parseSnapshot,
  snapshotCertificateIds,
} from '../approved-snapshot.service';
import type { Notice } from './types';

interface CertRow {
  id: string;
  pem: string;
  subject: string | null;
  valid_until: Date | string | null;
  publish_in_allowlist: unknown;
  use_for_login: unknown;
}

function thumbprintsOf(snapshot: unknown): { member: Set<string>; login: Set<string> } {
  const section = allowListSection(parseSnapshot(snapshot));
  const member = new Set(section?.member.thumbprints ?? []);
  // Older snapshots carry no login list: every published thumbprint may log in.
  const login = section?.loginThumbprints ? new Set(section.loginThumbprints) : member;
  return { member, login };
}

function fingerprint(pem: string): string | null {
  try {
    return sha512FingerprintFromPem(pem);
  } catch {
    return null;
  }
}

function dateOnly(value: Date | string | null): string {
  if (value === null) return '';
  return (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10);
}

export async function certUnapprovedNotices(instanceId: string): Promise<Notice[]> {
  const org = await db('organizations').where({ instance_id: instanceId }).first('identifier');
  if (!org) return [];
  const certs: CertRow[] = await db('certificates')
    .where({ organization_id: org.identifier })
    .where((q) => q.where('publish_in_allowlist', 1).orWhere('use_for_login', 1))
    .select('id', 'pem', 'subject', 'valid_until', 'publish_in_allowlist', 'use_for_login');
  if (certs.length === 0) return [];

  const approvedRow = await db('approval_requests')
    .where({ instance_id: instanceId, status: 'APPROVED' })
    .orderByRaw('COALESCE(resolved_at, created_at) DESC, id DESC')
    .first('snapshot_json');
  const approvedSnapshot = parseSnapshot(approvedRow?.snapshot_json);
  const approved = thumbprintsOf(approvedRow?.snapshot_json);
  // Legacy approved snapshot (no allowList section): judge by certificate id; when that is
  // unknown too, the approved state cannot be told, so emit nothing for this site.
  const legacy = approvedRow && !allowListSection(approvedSnapshot);
  const legacyIds = legacy ? snapshotCertificateIds(approvedSnapshot) : null;
  if (legacy && legacyIds === null) return [];
  const pendingRows: Array<{ snapshot_json: unknown }> = await db('approval_requests')
    .where({ instance_id: instanceId, status: 'PENDING' })
    .select('snapshot_json');
  const pending = pendingRows.map((r) => thumbprintsOf(r.snapshot_json));

  const notices: Notice[] = [];
  for (const cert of certs) {
    const fp = fingerprint(cert.pem);
    if (fp === null) continue;
    const published = Boolean(cert.publish_in_allowlist);
    const isApproved = legacyIds
      ? legacyIds.includes(cert.id)
      : published
        ? approved.member.has(fp)
        : approved.login.has(fp);
    if (isApproved) continue;
    const inPending = pending.some((p) => p.member.has(fp) || p.login.has(fp));
    const params: Notice['params'] = {
      subject: cert.subject ?? '',
      validUntil: dateOnly(cert.valid_until),
    };
    if (inPending) params.pending = 1;
    notices.push({
      key: `cert-unapproved:${cert.id}`,
      kind: 'STATE',
      type: 'CERT_UNAPPROVED',
      severity: inPending ? 'NORMAL' : 'IMPORTANT',
      params,
      // No deep link to the certificates card exists in the frontend: open the canvas.
      link: '/app',
    });
  }
  return notices;
}
