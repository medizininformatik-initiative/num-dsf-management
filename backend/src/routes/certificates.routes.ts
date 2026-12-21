/**
 * certificates.routes.ts – Certificate CRUD + renewal + upload preview + expiry probe
 * Also POST /:cid/verify-possession (proof of private-key possession via the TLS client certificate).
 * Dependencies: auth/instance middleware, certificate.service, certificate-possession.service,
 * lib/clientCert, sanitizeError
 *
 * SECURITY: PEM uploads are screened by rejectPrivateKey() before any
 * parsing or storage — see certificate.service.ts.
 */
import { Router, type Request } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { requireInstanceOwnership } from '../middleware/instance.middleware';
import { validate } from '../middleware/validate.middleware';
import {
  certificatePurposeSchema,
  createCertificateSchema,
  renewCertificateSchema,
} from '../schemas/certificate.schema';
import * as svc from '../services/certificate.service';
import { listForInstance as listLoginCertificates } from '../services/org-login-certificates.service';
import { db } from '../db/connection';
import { sanitizeError } from '../lib/sanitizeError';
import { asyncHandler } from '../lib/asyncHandler';
import { writeAuditLog } from '../services/audit.service';
import { isAdminCaller } from '../lib/isAdmin';
import { extractClientCert } from '../lib/clientCert';
import { verifyPossession } from '../services/certificate-possession.service';

const DENIAL_REASONS = new Set([
  'PRIVATE_KEY_REJECTED',
  'CA_BLACKLISTED',
  'CA_NOT_WHITELISTED',
  'CERT_REGISTERED_ELSEWHERE',
  'CERT_BLOCKED',
  'CERT_NOT_OV',
  'CERT_PERSONAL',
]);

/** Audit a refused certificate upload (never the PEM itself) without blocking the response. */
function auditCertificateDenial(req: Request, err: unknown): void {
  const reason = err instanceof Error ? err.message : '';
  if (!DENIAL_REASONS.has(reason)) return;
  writeAuditLog({
    userEmail: req.user?.email,
    instanceId: req.instance?.id,
    resourceType: 'CERTIFICATE',
    operation: 'DENIED',
    diffJson: { reason },
    ipAddress: req.ip || 'unknown',
  }).catch(() => {});
}

/**
 * Response meta of an upload or renewal: tells the client a certificate that is not OV or is
 * personal was stored as login-only (never published in the allow list).
 */
function loginOnlyMeta(cert: {
  allowListIneligibleReason: 'NOT_OV' | 'PERSONAL' | null;
}): { loginOnlyReason: 'NOT_OV' | 'PERSONAL' } | undefined {
  return cert.allowListIneligibleReason
    ? { loginOnlyReason: cert.allowListIneligibleReason }
    : undefined;
}

/** 409 when another organization holds the certificate or an incident blocked it, else 400. */
function uploadErrorStatus(err: unknown): number {
  const code = err instanceof Error ? err.message : '';
  return code === 'CERT_REGISTERED_ELSEWHERE' || code === 'CERT_BLOCKED' ? 409 : 400;
}

export const certificatesRouter = Router({ mergeParams: true });
certificatesRouter.use(requireAuth, requireInstanceOwnership);

certificatesRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ data: await svc.getCertificates(req.instance!.id) });
  }),
);

// Which certificates may log in as the organization (read-only; admins change
// this via /api/v1/admin/organizations/:identifier/login-certificates).
certificatesRouter.get(
  '/login-certificates',
  asyncHandler(async (req, res) => {
    res.json({ data: await listLoginCertificates(req.instance!.id) });
  }),
);

certificatesRouter.get(
  '/expiring',
  asyncHandler(async (req, res) => {
    const org = await db('organizations').where({ instance_id: req.instance!.id }).first();
    if (!org) return res.json({ data: [] });
    const ninetyDaysFromNow = new Date();
    ninetyDaysFromNow.setDate(ninetyDaysFromNow.getDate() + 90);
    const expiring = await db('certificates')
      .where({ organization_id: org.identifier })
      .where('valid_until', '<=', ninetyDaysFromNow)
      .select('id', 'subject', 'thumbprint', 'valid_until');
    res.json({ data: expiring });
  }),
);

certificatesRouter.post('/', validate(createCertificateSchema), async (req, res) => {
  try {
    const cert = await svc.createCertificate(
      req.instance!.id,
      req.body.pem,
      req.user!.email,
      req.ip || 'unknown',
      await isAdminCaller(req.user),
    );
    res.status(201).json({ data: cert, meta: loginOnlyMeta(cert) });
  } catch (err: unknown) {
    auditCertificateDenial(req, err);
    if (err instanceof Error && err.message === 'PRIVATE_KEY_REJECTED') {
      return res
        .status(400)
        .json({ error: { code: 'PRIVATE_KEY_REJECTED', message: 'Private keys are not allowed' } });
    }
    // Known business codes (INVALID_PEM, CA_BLACKLISTED, CA_NOT_WHITELISTED)
    // pass through so the UI can explain the rejection; anything else is masked.
    res.status(uploadErrorStatus(err)).json({ error: sanitizeError(err) });
  }
});

// Parse without storing, so the upload dialog can show what would be
// registered (subject, expiry, DSF fingerprint, issuer checks) before saving.
certificatesRouter.post('/preview', validate(createCertificateSchema), async (req, res) => {
  try {
    res.json({ data: await svc.previewCertificate(req.body.pem) });
  } catch (err: unknown) {
    auditCertificateDenial(req, err);
    if (err instanceof Error && err.message === 'PRIVATE_KEY_REJECTED') {
      return res
        .status(400)
        .json({ error: { code: 'PRIVATE_KEY_REJECTED', message: 'Private keys are not allowed' } });
    }
    res.status(400).json({ error: sanitizeError(err) });
  }
});

// Per certificate: publish in the allow list and/or use for login (takes effect with the next
// approved request). A site login (certificate session) may change it like the owner.
certificatesRouter.patch(
  '/:cid/purpose',
  validate(certificatePurposeSchema),
  asyncHandler(async (req, res) => {
    res.json({
      data: await svc.updateCertificatePurpose(
        req.instance!.id,
        req.params.cid,
        req.body,
        req.user!.email,
        req.ip || 'unknown',
      ),
    });
  }),
);

// Explicit proof of key possession: the browser must present this very certificate as TLS client
// certificate on this request (read only through the trusted-proxy helper).
certificatesRouter.post(
  '/:cid/verify-possession',
  asyncHandler(async (req, res) => {
    const presented = extractClientCert(req);
    if (!presented) {
      return res.status(409).json({
        error: {
          code: 'NO_CLIENT_CERTIFICATE',
          message: 'The browser did not present a client certificate.',
        },
      });
    }
    try {
      res.json({
        data: await verifyPossession(
          req.instance!.id,
          req.params.cid,
          presented.thumbprint,
          req.user!.email,
          req.ip || 'unknown',
        ),
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'CLIENT_CERTIFICATE_MISMATCH') {
        return res.status(409).json({
          error: {
            code: 'CLIENT_CERTIFICATE_MISMATCH',
            message: 'The presented client certificate is a different certificate.',
          },
        });
      }
      throw err;
    }
  }),
);

certificatesRouter.delete(
  '/:cid',
  asyncHandler(async (req, res) => {
    await svc.deleteCertificate(
      req.instance!.id,
      req.params.cid,
      req.user!.email,
      req.ip || 'unknown',
    );
    res.json({ data: { deleted: true } });
  }),
);

certificatesRouter.post('/:cid/renew', validate(renewCertificateSchema), async (req, res) => {
  try {
    const cert = await svc.renewCertificate(
      req.instance!.id,
      req.params.cid,
      req.body,
      req.user!.email,
      req.ip || 'unknown',
      await isAdminCaller(req.user),
    );
    res.json({ data: cert, meta: loginOnlyMeta(cert) });
  } catch (err: unknown) {
    auditCertificateDenial(req, err);
    if (err instanceof Error && err.message === 'PRIVATE_KEY_REJECTED') {
      return res
        .status(400)
        .json({ error: { code: 'PRIVATE_KEY_REJECTED', message: 'Private keys are not allowed' } });
    }
    res.status(uploadErrorStatus(err)).json({ error: sanitizeError(err) });
  }
});
