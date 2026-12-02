/**
 * certificate-possession.service.ts – Proof that a site holds the private key of a certificate
 * (certificates.possession_verified_at, migration 042). The proof is a TLS client certificate the
 * browser presented, taken from the trusted proxy headers by lib/clientCert.extractClientCert
 * (never read here). Informational only: not part of the approval snapshot, gates nothing.
 * Two ways in: an explicit confirmation (verifyPossession) and a successful certificate login
 * (markPossessionByThumbprint, best effort, own organization only). The PEM is never logged or returned.
 * Dependencies: db/connection, services/audit.service, services/certificate.service, lib/logger
 */
import { db } from '../db/connection';
import { writeAuditLog } from './audit.service';
import { getCertificates } from './certificate.service';
import { logger } from '../lib/logger';

/**
 * Mark certificate `certId` of the instance as proven, when the presented client certificate has
 * this certificate's SHA-256 thumbprint (case-insensitive hex).
 * Side-effects: sets possession_verified_at = now and writes an UPDATE audit log.
 * @throws ORGANIZATION_NOT_FOUND / CERTIFICATE_NOT_FOUND
 * @throws CLIENT_CERTIFICATE_MISMATCH when the presented certificate is another one.
 * @returns the updated certificate in its API shape.
 */
export async function verifyPossession(
  instanceId: string,
  certId: string,
  presentedThumbprint: string,
  userEmail: string,
  ipAddress: string,
): Promise<Awaited<ReturnType<typeof getCertificates>>[number]> {
  const org = await db('organizations').where({ instance_id: instanceId }).first();
  if (!org) throw new Error('ORGANIZATION_NOT_FOUND');
  const cert = await db('certificates')
    .where({ id: certId, organization_id: org.identifier })
    .first();
  if (!cert) throw new Error('CERTIFICATE_NOT_FOUND');
  if (String(cert.thumbprint).toLowerCase() !== presentedThumbprint.toLowerCase()) {
    throw new Error('CLIENT_CERTIFICATE_MISMATCH');
  }
  await db('certificates').where({ id: certId }).update({ possession_verified_at: new Date() });
  await writeAuditLog({
    userEmail,
    instanceId,
    resourceType: 'CERTIFICATE',
    resourceId: certId,
    operation: 'UPDATE',
    diffJson: { action: 'certificate_possession_verified', method: 'explicit' },
    ipAddress,
  });
  const updated = (await getCertificates(instanceId)).find((c) => c.id === certId);
  if (!updated) throw new Error('CERTIFICATE_NOT_FOUND');
  return updated;
}

/**
 * After a successful organization certificate login: the certificate rows with the presented
 * SHA-256 thumbprint that belong to the organization of the login's instance count as proven now.
 * Other organizations holding the same certificate are untouched. Best effort; a failure is
 * logged and never thrown.
 */
export async function markPossessionByThumbprint(
  presentedThumbprint: string,
  instanceId: string,
): Promise<void> {
  try {
    await db('certificates')
      .whereRaw('LOWER(thumbprint) = ?', [presentedThumbprint.toLowerCase()])
      .whereIn(
        'organization_id',
        db('organizations').select('identifier').where({ instance_id: instanceId }),
      )
      .update({ possession_verified_at: new Date() });
  } catch (err: unknown) {
    logger.warn(
      `could not record key possession: ${err instanceof Error ? err.message : 'unknown error'}`,
    );
  }
}
