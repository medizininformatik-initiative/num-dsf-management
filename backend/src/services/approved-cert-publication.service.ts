/**
 * approved-cert-publication.service.ts – Which certificates the site's last APPROVED request
 * already publishes in the allow list. A published certificate that is not OV (or is personal)
 * stays published until it expires, so "already approved" decides whether it may be switched back
 * on, whether a submit accepts it and whether the card says it stays published.
 * A thumbprint counts when it is in the snapshot's certificates (SHA-256, published) or in its
 * allowList.member.thumbprints (SHA-512, what the bundle really publishes); compared
 * case-insensitively.
 * Dependencies: db, approved-snapshot.service, lib/certFingerprint
 */
import type { Knex } from 'knex';
import { db } from '../db/connection';
import { sha512FingerprintFromPem } from '../lib/certFingerprint';
import { allowListSection, parseSnapshot } from './approved-snapshot.service';

/** Lower-case SHA-256 and SHA-512 thumbprints published by the last approved snapshot. */
export async function approvedPublishedThumbprints(
  instanceId: string,
  conn: Knex | Knex.Transaction = db,
): Promise<Set<string>> {
  const approved = await conn('approval_requests')
    .where({ instance_id: instanceId, status: 'APPROVED' })
    .orderByRaw('COALESCE(resolved_at, created_at) DESC')
    .first('snapshot_json');
  const published = new Set<string>();
  if (!approved) return published;
  const snapshot = parseSnapshot(approved.snapshot_json);
  const certificates = snapshot?.certificates;
  if (Array.isArray(certificates)) {
    for (const c of certificates as Array<{
      thumbprint?: unknown;
      publish_in_allowlist?: unknown;
    }>) {
      if (typeof c?.thumbprint === 'string' && c.publish_in_allowlist !== false) {
        published.add(c.thumbprint.toLowerCase());
      }
    }
  }
  for (const t of allowListSection(snapshot)?.member.thumbprints ?? []) {
    if (typeof t === 'string') published.add(t.toLowerCase());
  }
  return published;
}

/** Whether a certificate row (SHA-256 `thumbprint` and PEM) is published by the approved set. */
export function isApprovedPublished(
  approved: Set<string>,
  cert: { thumbprint: string; pem: string },
): boolean {
  if (approved.has(cert.thumbprint.toLowerCase())) return true;
  try {
    return approved.has(sha512FingerprintFromPem(cert.pem).toLowerCase());
  } catch {
    return false;
  }
}
