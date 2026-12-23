/**
 * certificate.service.ts – PEM parsing, private key check, CRUD
 * SECURITY CRITICAL: Private keys IMMEDIATELY rejected, PEM NEVER in logs
 * Thumbprints blocked by an incident are refused (incident-blocks.service).
 */
import crypto from 'crypto';
import type { Knex } from 'knex';
import { db } from '../db/connection';
import { writeAuditLog } from './audit.service';
import { isCaBlacklisted } from './ca-blacklist.service';
import {
  isIssuerWhitelisted,
  isWhitelistEnforced,
  whitelistedIssuers,
} from './ca-whitelist.service';
import { errMessage } from '../lib/errMessage';
import { describeCertificate } from '../lib/certDescribe';
import { allowListEligibility, type AllowListIneligibleReason } from '../lib/certOv';
import {
  sha512FingerprintFromPem,
  rejectPrivateKeyMaterial,
  canonicalCertificatePem,
  assertLeafCertificate,
} from '../lib/certFingerprint';
import {
  linkUploadedCertificate,
  unlinkRenewedCertificate,
} from './login-certificate-sync.service';
import {
  lockOrganization,
  recordRemoval,
  recordSystemLoginChange,
} from './org-login-certificates.service';
import { isFingerprintBlocked } from './incident-blocks.service';
import { v4 as uuidv4 } from 'uuid';
import { CertRuleError } from '../lib/certRuleError';
import {
  approvedPublishedThumbprints,
  isApprovedPublished,
} from './approved-cert-publication.service';

// Columns selected for the API-facing certificate row, before the
// pem-to-thumbprintSha512 projection in toApiCertificates() below. A
// concrete interface (rather than Knex's implicit `any`) keeps that
// projection's result properly typed instead of collapsing to `any`.
/** Columns of a certificate row the API shape is derived from. */
const CERTIFICATE_COLUMNS = [
  'id',
  'organization_id',
  'subject',
  'thumbprint',
  'valid_until',
  'created_at',
  'pem',
  'uploaded_by_admin',
  'publish_in_allowlist',
  'use_for_login',
  'possession_verified_at',
] as const;

interface CertificateRow {
  id: string;
  organization_id: string;
  subject: string;
  thumbprint: string;
  valid_until: Date | string | null;
  created_at: Date | string;
  pem: string;
  uploaded_by_admin?: number | null;
  publish_in_allowlist?: number | boolean;
  use_for_login?: number | boolean;
  possession_verified_at?: Date | string | null;
}

/**
 * Guard against a private key reaching storage or logs. SECURITY CRITICAL.
 * Recognizes PEM, PGP, SSH2 and PuTTY private keys (lib/certFingerprint
 * PRIVATE_KEY_MARKER), case-insensitive.
 * @throws PRIVATE_KEY_REJECTED if the text contains private-key material.
 */
export function rejectPrivateKey(pem: string): void {
  rejectPrivateKeyMaterial(pem);
}

/**
 * Parse an X.509 PEM into subject, SHA-256 thumbprint, expiry, and issuer DN.
 * Rejects private keys before parsing; never logs the PEM.
 * @throws PRIVATE_KEY_REJECTED if the PEM carries a private key.
 * @throws INVALID_PEM if the certificate cannot be parsed.
 */
export function parseCertificate(pem: string): {
  subject: string;
  thumbprint: string;
  validUntil: Date;
  issuerDn: string;
} {
  rejectPrivateKey(pem);
  try {
    // node:crypto rather than node-forge: forge reads RSA keys only and threw
    // on EC certificates, which GEANT/HARICA issue for DSF sites too.
    const cert = new crypto.X509Certificate(pem);
    const subjectRdns = cert.subject.split('\n');
    const subject =
      subjectRdns.find((rdn) => rdn.startsWith('CN='))?.slice(3) || subjectRdns.join(', ');
    const thumbprint = crypto.createHash('sha256').update(cert.raw).digest('hex').toUpperCase();
    const validUntil = new Date(cert.validTo);
    // Issuer Subject DN in certificate order, used by the CA-blacklist gate
    // (normalizeDn compares RDNs order- and case-insensitively).
    const issuerDn = cert.issuer.split('\n').join(',');
    return { subject, thumbprint, validUntil, issuerDn };
  } catch (err: unknown) {
    if (errMessage(err) === 'PRIVATE_KEY_REJECTED') throw err;
    throw new Error('INVALID_PEM');
  }
}

/** DSF SHA-512 thumbprint of a stored PEM; empty for corrupted at-rest data. */
function thumbprintOf(pem: string): string {
  try {
    return sha512FingerprintFromPem(pem);
  } catch {
    return '';
  }
}

/** Issuer DN of a stored PEM; empty for corrupted at-rest data. */
function issuerOf(pem: string): string {
  try {
    return parseCertificate(pem).issuerDn;
  } catch {
    return '';
  }
}

/** Validity start, subject DN and DNS names of a stored PEM; blank for corrupted at-rest data. */
function detailsOf(pem: string): { validFrom: string | null; subjectDn: string; sanDns: string[] } {
  const d = describeCertificate(pem);
  return {
    validFrom: d?.notBefore ?? null,
    subjectDn: d?.subjectDn ?? '',
    sanDns: d?.sanDns ?? [],
  };
}

/**
 * API shape of certificate rows: the DSF SHA-512 thumbprint (128 lower-case
 * hex) and the issuer DN, with whether that issuer is a CA DSF accepts in
 * production (CA whitelist), are derived from the stored PEM; the PEM itself
 * is stripped, the certificates API never returns raw PEM content.
 */
async function toApiCertificates<
  T extends {
    pem: string;
    uploaded_by_admin?: number | null;
    publish_in_allowlist?: number | boolean;
    use_for_login?: number | boolean;
    possession_verified_at?: Date | string | null;
    thumbprint?: string;
  },
>(
  rows: T[],
  approvedPublished: Set<string> = new Set(),
): Promise<
  Array<
    Omit<
      T,
      | 'pem'
      | 'uploaded_by_admin'
      | 'publish_in_allowlist'
      | 'use_for_login'
      | 'possession_verified_at'
    > & {
      /** When the browser last presented this certificate (key possession proven), ISO or null. */
      possessionVerifiedAt: string | null;
      /** Published in the allow list (migration 040). */
      publishInAllowlist: boolean;
      /** May log in as the organization once approved (migration 040). */
      useForLogin: boolean;
      /** Why the certificate may not be newly published (login-only), null when it may (lib/certOv). */
      allowListIneligibleReason: AllowListIneligibleReason | null;
      /** The site's last approved request already publishes this certificate in the allow list. */
      publishedInApprovedAllowList: boolean;
      thumbprintSha512: string;
      issuerDn: string;
      issuerTrusted: boolean;
      uploadedByClinic: boolean;
      /** Validity start (ISO), full subject DN and DNS names, derived from the PEM. */
      validFrom: string | null;
      subjectDn: string;
      sanDns: string[];
    }
  >
> {
  const issuers = rows.map((r) => issuerOf(r.pem));
  const trusted = await whitelistedIssuers(issuers.filter(Boolean));
  return rows.map(
    (
      {
        pem,
        uploaded_by_admin,
        publish_in_allowlist,
        use_for_login,
        possession_verified_at,
        ...rest
      },
      i,
    ) => ({
      ...rest,
      possessionVerifiedAt: possession_verified_at
        ? new Date(possession_verified_at).toISOString()
        : null,
      // Rows from before migration 040 count as both.
      publishInAllowlist: publish_in_allowlist === undefined || !!publish_in_allowlist,
      useForLogin: use_for_login === undefined || !!use_for_login,
      allowListIneligibleReason: allowListEligibility(pem).reason,
      publishedInApprovedAllowList: isApprovedPublished(approvedPublished, {
        thumbprint: rest.thumbprint ?? '',
        pem,
      }),
      // Only a certificate the clinic itself uploaded may become a login
      // certificate; unknown (NULL) counts as not uploaded by the clinic.
      uploadedByClinic: uploaded_by_admin === 0,
      // One unreadable row must not take the whole list down; the allow-list
      // bundle still refuses it (CERTIFICATE_PEM_INVALID).
      thumbprintSha512: thumbprintOf(pem),
      issuerDn: issuers[i],
      issuerTrusted: trusted.has(issuers[i]),
      ...detailsOf(pem),
    }),
  );
}

/**
 * Refuse issuers outside the CA whitelist when CA_WHITELIST_ENFORCE=true.
 * @throws CA_NOT_WHITELISTED
 */
async function assertIssuerAllowed(issuerDn: string): Promise<void> {
  if (isWhitelistEnforced() && !(await isIssuerWhitelisted(issuerDn))) {
    throw new Error('CA_NOT_WHITELISTED');
  }
}

/**
 * The PEM an upload stores: exactly one certificate block, re-encoded
 * canonically (lib/certFingerprint.canonicalCertificatePem). The raw upload
 * itself is never stored or logged. A CA certificate is refused: DSF site
 * certificates are end-entity certificates.
 * @throws PRIVATE_KEY_REJECTED / INVALID_PEM / CA_CERTIFICATE_REJECTED
 */
export function uploadedCertificatePem(rawPem: string): string {
  const pem = canonicalCertificatePem(rawPem);
  assertLeafCertificate(pem);
  return pem;
}

/**
 * Parse a PEM without storing it, for the upload preview: what the portal
 * would register (subject, expiry, both thumbprints) and how the upload
 * checks would decide (blacklisted issuer, issuer on the CA whitelist).
 * Applies the same input checks as an upload (uploadedCertificatePem).
 * @throws PRIVATE_KEY_REJECTED / INVALID_PEM on a bad PEM.
 */
export async function previewCertificate(rawPem: string): Promise<{
  subject: string;
  validUntil: Date;
  thumbprint: string;
  thumbprintSha512: string;
  issuerDn: string;
  issuerTrusted: boolean;
  issuerBlacklisted: boolean;
  whitelistEnforced: boolean;
}> {
  const pem = uploadedCertificatePem(rawPem);
  const { subject, thumbprint, validUntil, issuerDn } = parseCertificate(pem);
  return {
    subject,
    validUntil,
    thumbprint,
    thumbprintSha512: sha512FingerprintFromPem(pem),
    issuerDn,
    issuerTrusted: await isIssuerWhitelisted(issuerDn),
    issuerBlacklisted: await isCaBlacklisted({ subjectDn: issuerDn }),
    whitelistEnforced: isWhitelistEnforced(),
  };
}

export async function getCertificates(instanceId: string) {
  const org = await db('organizations').where({ instance_id: instanceId }).first();
  if (!org) return [];
  const rows: CertificateRow[] = await db('certificates')
    .where({ organization_id: org.identifier })
    .select(...CERTIFICATE_COLUMNS)
    .orderBy('created_at', 'desc');
  return toApiCertificates(rows, await approvedPublishedThumbprints(instanceId));
}

/**
 * Lock a SHA-512 fingerprint in certificate_thumbprint_locks (migration 034)
 * until the transaction ends. The key is the SHA-256 of "sha512:<fingerprint>"
 * (64 hex characters, the column's size); it cannot collide with a real
 * certificate thumbprint in practice. No migration needed.
 */
export async function lockFingerprint(trx: Knex.Transaction, fingerprint: string): Promise<void> {
  const key = crypto.createHash('sha256').update(`sha512:${fingerprint}`).digest('hex');
  await trx('certificate_thumbprint_locks')
    .insert({ thumbprint: key })
    .onConflict('thumbprint')
    .merge();
}

/**
 * Organizations other than `exceptOrganization` that registered a certificate
 * with this SHA-512 fingerprint (computed in SQL from the stored PEM, as in
 * migration 029).
 */
export async function certificateOwnersOfFingerprint(
  conn: Knex | Knex.Transaction,
  fingerprint: string,
  exceptOrganization: string,
): Promise<string[]> {
  return conn('certificates')
    .whereNot({ organization_id: exceptOrganization })
    .whereRaw(
      `SHA2(FROM_BASE64(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(pem,
        '-----BEGIN CERTIFICATE-----', ''), '-----END CERTIFICATE-----', ''),
        CHAR(13), ''), CHAR(10), ''), ' ', '')), 512) = ?`,
      [fingerprint.toLowerCase()],
    )
    .distinct('organization_id')
    .pluck('organization_id');
}

/**
 * A certificate belongs to one organization: refuse a PEM whose thumbprint
 * another organization registered or claims as client_cert_thumbprint, or
 * whose SHA-512 fingerprint logs in for one.
 * Call inside the insert transaction: it first locks the thumbprint's row in
 * certificate_thumbprint_locks (migration 034) until commit, so a concurrent registration
 * of the same thumbprint waits for this transaction and then sees its row.
 * The reads are locking reads, so they see rows committed after the
 * transaction's snapshot. A thumbprint blocked by an incident (migration 035)
 * is refused for every organization.
 * @throws CERT_BLOCKED / CERT_REGISTERED_ELSEWHERE
 */
async function assertNotRegisteredElsewhere(
  trx: Knex.Transaction,
  organizationId: string,
  thumbprint: string,
  pem: string,
): Promise<void> {
  // ON DUPLICATE KEY UPDATE takes the exclusive row lock at once (INSERT IGNORE
  // would take a shared one, and two waiters upgrading it would deadlock).
  await trx('certificate_thumbprint_locks').insert({ thumbprint }).onConflict('thumbprint').merge();
  // Second key, derived from the SHA-512 fingerprint: the onboarding import
  // only knows that one and takes the same lock (always after the thumbprint
  // one here, so the two paths cannot deadlock).
  await lockFingerprint(trx, sha512FingerprintFromPem(pem));
  if (await isFingerprintBlocked(sha512FingerprintFromPem(pem), trx)) {
    throw new Error('CERT_BLOCKED');
  }
  const cert = await trx('certificates')
    .where({ thumbprint })
    .whereNot({ organization_id: organizationId })
    .forShare()
    .first('id');
  const login = await trx('org_login_certificates')
    .where({ fingerprint: sha512FingerprintFromPem(pem) })
    .whereNot({ organization_id: organizationId })
    .forShare()
    .first('fingerprint');
  // The legacy SHA-256 login thumbprint of another organization (/fhir
  // resolves sites by it as well).
  const claim = await trx('organizations')
    .whereRaw('LOWER(client_cert_thumbprint) = ?', [thumbprint.toLowerCase()])
    .whereNot({ identifier: organizationId })
    .forShare()
    .first('identifier');
  if (cert || login || claim) throw new Error('CERT_REGISTERED_ELSEWHERE');
}

/**
 * Validate and store a certificate for the instance's organization.
 * `uploadedByAdmin` records whether an admin session uploaded it (default true = unknown,
 * not eligible as login certificate; the clinic itself passes false).
 * Side-effects: inserts a certificates row and writes a CREATE audit log.
 * @throws PRIVATE_KEY_REJECTED / INVALID_PEM on a bad PEM.
 * @throws ORGANIZATION_NOT_FOUND if the instance has no organization.
 * @throws CA_BLACKLISTED if the issuing CA is blacklisted.
 * @throws CA_NOT_WHITELISTED if the whitelist is enforced and the issuer is not on it.
 * @throws CERT_REGISTERED_ELSEWHERE if another organization holds the certificate.
 * @throws CERT_BLOCKED if an incident blocked the certificate.
 * A certificate that is not an OV certificate (no O or no C in the subject) or that is a
 * personal certificate is stored as login-only: publish_in_allowlist = 0.
 */
export async function createCertificate(
  instanceId: string,
  rawPem: string,
  userEmail: string,
  ipAddress: string,
  uploadedByAdmin = true,
) {
  const pem = uploadedCertificatePem(rawPem);
  const org = await db('organizations').where({ instance_id: instanceId }).first();
  if (!org) throw new Error('ORGANIZATION_NOT_FOUND');
  const { subject, thumbprint, validUntil, issuerDn } = parseCertificate(pem);
  if (await isCaBlacklisted({ subjectDn: issuerDn })) {
    throw new Error('CA_BLACKLISTED');
  }
  await assertIssuerAllowed(issuerDn);
  const id = uuidv4();
  const { eligible } = allowListEligibility(pem);
  await db.transaction(async (trx) => {
    await assertNotRegisteredElsewhere(trx, org.identifier, thumbprint, pem);
    await trx('certificates').insert({
      id,
      organization_id: org.identifier,
      pem,
      subject,
      thumbprint,
      valid_until: validUntil,
      created_at: new Date(),
      uploaded_by: userEmail,
      uploaded_by_admin: uploadedByAdmin ? 1 : 0,
      publish_in_allowlist: eligible ? 1 : 0,
    });
    await linkUploadedCertificate(trx, org.identifier, id, pem, validUntil);
  });
  await writeAuditLog({
    userEmail,
    instanceId,
    resourceType: 'CERTIFICATE',
    resourceId: id,
    operation: 'CREATE',
    diffJson: { subject, thumbprint, validUntil },
    ipAddress,
  });
  const row: CertificateRow = await db('certificates')
    .where({ id })
    .select(...CERTIFICATE_COLUMNS)
    .first();
  return (await toApiCertificates([row], await approvedPublishedThumbprints(instanceId)))[0];
}

export async function deleteCertificate(
  instanceId: string,
  certId: string,
  userEmail: string,
  ipAddress: string,
) {
  const org = await db('organizations').where({ instance_id: instanceId }).first();
  if (!org) throw new Error('ORGANIZATION_NOT_FOUND');
  const cert = await db('certificates')
    .where({ id: certId, organization_id: org.identifier })
    .first();
  if (!cert) throw new Error('CERTIFICATE_NOT_FOUND');
  // A login entry linked to this certificate goes with it (FK cascade): a
  // deleted, possibly compromised certificate must not keep logging in. Unlike
  // a renewal (unlinkRenewedCertificate) there is no successor, so the clinic
  // is told like about every other login change, and the removal is recorded.
  const logins = await db.transaction(async (trx) => {
    await lockOrganization(trx, org.identifier);
    const linked: string[] = await trx('org_login_certificates')
      .where({ certificate_id: certId })
      .pluck('fingerprint');
    await trx('certificates').where({ id: certId }).delete();
    for (const fp of linked) await recordRemoval(trx, org.identifier, fp, userEmail);
    return linked;
  });
  for (const fp of logins) {
    await recordSystemLoginChange(org.identifier, 'disable', userEmail, fp, 'certificate_deleted');
  }
  await writeAuditLog({
    userEmail,
    instanceId,
    resourceType: 'CERTIFICATE',
    resourceId: certId,
    operation: 'DELETE',
    ipAddress,
  });
}

/**
 * Atomically replace a certificate: insert the new PEM and delete the old one.
 * Side-effects: runs in a transaction and writes audit logs for both actions.
 * @throws PRIVATE_KEY_REJECTED / INVALID_PEM on a bad PEM.
 * @throws ORGANIZATION_NOT_FOUND / CERTIFICATE_NOT_FOUND if the org or old cert is missing.
 * @throws CA_BLACKLISTED if the issuing CA is blacklisted.
 * @throws CA_NOT_WHITELISTED if the whitelist is enforced and the issuer is not on it.
 * @throws CERT_REGISTERED_ELSEWHERE if another organization holds the new certificate.
 * @throws CERT_BLOCKED if an incident blocked the new certificate.
 */
export async function renewCertificate(
  instanceId: string,
  oldCertId: string,
  body: { pem: string },
  userEmail: string,
  ipAddress: string,
  uploadedByAdmin = true,
) {
  const pem = uploadedCertificatePem(body.pem);
  const { subject, thumbprint, validUntil, issuerDn } = parseCertificate(pem);
  if (await isCaBlacklisted({ subjectDn: issuerDn })) {
    throw new Error('CA_BLACKLISTED');
  }
  await assertIssuerAllowed(issuerDn);

  const renewed = await db.transaction(async (trx) => {
    // Lock old cert row and verify it belongs to this instance's org
    const org = await trx('organizations').where({ instance_id: instanceId }).first();
    if (!org) throw new Error('ORGANIZATION_NOT_FOUND');

    const oldCert = await trx('certificates')
      .where({ id: oldCertId, organization_id: org.identifier })
      .forUpdate()
      .first();
    if (!oldCert) throw new Error('CERTIFICATE_NOT_FOUND');
    // A published certificate is only replaced by an eligible one: the old one stays published
    // until it expires (nothing is deleted here). A login-only certificate may be renewed by any.
    const successor = allowListEligibility(pem);
    if (oldCert.publish_in_allowlist && successor.reason) {
      throw new CertRuleError(successor.reason, 'renewal', { certificateId: oldCertId, subject });
    }
    await assertNotRegisteredElsewhere(trx, org.identifier, thumbprint, pem);

    // Insert new cert
    const newId = uuidv4();
    await trx('certificates').insert({
      id: newId,
      organization_id: org.identifier,
      pem,
      subject,
      thumbprint,
      valid_until: validUntil,
      created_at: new Date(),
      uploaded_by: userEmail,
      uploaded_by_admin: uploadedByAdmin ? 1 : 0,
      // The successor keeps what the replaced certificate was used for, except that an
      // ineligible certificate (not OV, or personal) is never published.
      publish_in_allowlist: allowListEligibility(pem).eligible ? oldCert.publish_in_allowlist : 0,
      use_for_login: oldCert.use_for_login,
    });

    // Delete old cert; its login entry stays until the old certificate expires
    await unlinkRenewedCertificate(trx, oldCertId);
    await trx('certificates').where({ id: oldCertId }).delete();
    await linkUploadedCertificate(trx, org.identifier, newId, pem, validUntil);

    // Audit both actions (outside transaction lock; failures must not block)
    await writeAuditLog({
      userEmail,
      instanceId,
      resourceType: 'CERTIFICATE',
      resourceId: newId,
      operation: 'CREATE',
      diffJson: { subject, thumbprint, validUntil, renewedFrom: oldCertId },
      ipAddress,
    });
    await writeAuditLog({
      userEmail,
      instanceId,
      resourceType: 'CERTIFICATE',
      resourceId: oldCertId,
      operation: 'DELETE',
      diffJson: { replacedBy: newId },
      ipAddress,
    });

    const row: CertificateRow = await trx('certificates')
      .where({ id: newId })
      .select(...CERTIFICATE_COLUMNS)
      .first();
    return row;
  });
  return (await toApiCertificates([renewed], await approvedPublishedThumbprints(instanceId)))[0];
}

export interface CertificatePurposePatch {
  publishInAllowlist?: boolean;
  useForLogin?: boolean;
}

/**
 * Set what a certificate is used for: published in the allow list and/or
 * usable for login. The change only takes effect with the next approved
 * request (the approval snapshot carries both flags).
 * Side-effects: writes an UPDATE audit log with the old and new values.
 * @throws ORGANIZATION_NOT_FOUND / CERTIFICATE_NOT_FOUND
 * @throws CERT_NOT_OV / CERT_PERSONAL when publishing is switched on for an ineligible certificate
 *   that the last approved request does not already publish.
 */
export async function updateCertificatePurpose(
  instanceId: string,
  certId: string,
  patch: CertificatePurposePatch,
  userEmail: string,
  ipAddress: string,
) {
  const org = await db('organizations').where({ instance_id: instanceId }).first();
  if (!org) throw new Error('ORGANIZATION_NOT_FOUND');
  const cert = await db('certificates')
    .where({ id: certId, organization_id: org.identifier })
    .first();
  if (!cert) throw new Error('CERTIFICATE_NOT_FOUND');
  // Publishing may only be switched on for an eligible certificate, or one the last approved
  // request already publishes (it stays published until it expires, so a misclick on "off" can be
  // undone); switching it off is always allowed.
  const approvedPublished = await approvedPublishedThumbprints(instanceId);
  if (patch.publishInAllowlist === true && !cert.publish_in_allowlist) {
    const { reason } = allowListEligibility(cert.pem);
    if (reason && !isApprovedPublished(approvedPublished, cert)) {
      throw new CertRuleError(reason, 'purpose', { certificateId: certId, subject: cert.subject });
    }
  }
  const next = {
    publish_in_allowlist:
      patch.publishInAllowlist === undefined
        ? cert.publish_in_allowlist
        : patch.publishInAllowlist
          ? 1
          : 0,
    use_for_login: patch.useForLogin === undefined ? cert.use_for_login : patch.useForLogin ? 1 : 0,
  };
  await db('certificates').where({ id: certId }).update(next);
  await writeAuditLog({
    userEmail,
    instanceId,
    resourceType: 'CERTIFICATE',
    resourceId: certId,
    operation: 'UPDATE',
    diffJson: {
      action: 'certificate_purpose',
      publishInAllowlist: [!!cert.publish_in_allowlist, !!next.publish_in_allowlist],
      useForLogin: [!!cert.use_for_login, !!next.use_for_login],
    },
    ipAddress,
  });
  const row: CertificateRow = await db('certificates')
    .where({ id: certId })
    .select(...CERTIFICATE_COLUMNS)
    .first();
  return (await toApiCertificates([row], approvedPublished))[0];
}
