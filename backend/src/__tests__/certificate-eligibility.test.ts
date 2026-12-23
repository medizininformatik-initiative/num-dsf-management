/**
 * certificate-eligibility.test.ts – A certificate that is not an OV certificate (no O or no C) or
 * is a personal certificate may log in but is never newly published in the allow list: upload and
 * renewal store it with publish_in_allowlist = 0, switching publishing on is refused
 * (CERT_NOT_OV / CERT_PERSONAL), and an approval request that newly publishes one is refused.
 * Already published ones stay published (only warned about).
 * Dependencies: db, certificate.service, approval.service, helpers/allowListSites, node-forge
 */
import forge from 'node-forge';
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import {
  createCertificate,
  renewCertificate,
  updateCertificatePurpose,
} from '../services/certificate.service';
import { submitApproval } from '../services/approval.service';
import { parseCertificate } from '../services/certificate.service';
import { sha512FingerprintFromPem } from '../lib/certFingerprint';
import { loadAllowListInput, renderFullBundle } from '../services/fhir.service';
import { removeSites, seedSite, type Site } from './helpers/allowListSites';

const ip = '127.0.0.1';
const sites: Site[] = [];

afterAll(async () => {
  await removeSites(sites);
});

type Kind = 'ov' | 'noO' | 'personal';

/** A self-signed test certificate: OV server, server without O, or a personal S/MIME one. */
function certPem(kind: Kind, host: string): string {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 1024 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = uuidv4().replace(/-/g, '').slice(0, 16);
  cert.validity.notBefore = new Date('2024-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2035-01-01T00:00:00Z');
  const c = { shortName: 'C', value: 'DE' };
  const o = { shortName: 'O', value: 'Example Klinikum' };
  if (kind === 'personal') {
    cert.setSubject([c, o, { shortName: 'CN', value: 'Erika Mustermann' }]);
    cert.setIssuer([c, { shortName: 'CN', value: 'Example S/MIME CA' }]);
    cert.setExtensions([
      { name: 'subjectAltName', altNames: [{ type: 1, value: 'erika@example.de' }] },
    ]);
  } else {
    const subject = [c, ...(kind === 'ov' ? [o] : []), { shortName: 'CN', value: host }];
    cert.setSubject(subject);
    cert.setIssuer(subject);
    cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 2, value: host }] }]);
  }
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}

async function newSite(label: string): Promise<Site> {
  const site = await seedSite({ label, certificate: false, approval: null });
  sites.push(site);
  return site;
}

async function row(id: string) {
  return db('certificates').where({ id }).first('publish_in_allowlist', 'use_for_login');
}

/** Insert a certificate row directly, as data from before the rule. */
async function insertRow(site: Site, pem: string, publish: boolean): Promise<string> {
  const { subject, thumbprint, validUntil } = parseCertificate(pem);
  const id = uuidv4();
  await db('certificates').insert({
    id,
    organization_id: site.orgId,
    pem,
    subject,
    thumbprint,
    valid_until: validUntil,
    created_at: new Date(),
    uploaded_by: site.email,
    uploaded_by_admin: 0,
    publish_in_allowlist: publish ? 1 : 0,
    use_for_login: 1,
  });
  return id;
}

/** An APPROVED request with the given snapshot parts. */
async function approveWith(site: Site, snapshot: Record<string, unknown>): Promise<void> {
  await db('approval_requests').insert({
    id: uuidv4(),
    instance_id: site.instanceId,
    status: 'APPROVED',
    created_at: new Date(),
    submitted_at: new Date(),
    resolved_at: new Date(),
    snapshot_json: JSON.stringify(snapshot),
  });
}

describe('upload', () => {
  it('publishes an OV server certificate', async () => {
    const site = await newSite('elig-up-ov');
    const dto = await createCertificate(
      site.instanceId,
      certPem('ov', `ov.${site.orgId}`),
      site.email,
      ip,
      false,
    );
    expect(dto.publishInAllowlist).toBe(true);
    expect(dto.allowListIneligibleReason).toBeNull();
  });

  it('stores a certificate without O as login-only', async () => {
    const site = await newSite('elig-up-noo');
    const dto = await createCertificate(
      site.instanceId,
      certPem('noO', `noo.${site.orgId}`),
      site.email,
      ip,
      false,
    );
    expect(dto.publishInAllowlist).toBe(false);
    expect(dto.useForLogin).toBe(true);
    expect(dto.allowListIneligibleReason).toBe('NOT_OV');
    expect(await row(dto.id)).toMatchObject({ publish_in_allowlist: 0, use_for_login: 1 });
  });

  it('stores a personal S/MIME certificate with O and C as login-only', async () => {
    const site = await newSite('elig-up-personal');
    const dto = await createCertificate(
      site.instanceId,
      certPem('personal', site.orgId),
      site.email,
      ip,
      false,
    );
    expect(dto.publishInAllowlist).toBe(false);
    expect(dto.useForLogin).toBe(true);
    expect(dto.allowListIneligibleReason).toBe('PERSONAL');
  });
});

describe('renewal', () => {
  it('refuses an ineligible successor of a published certificate and keeps the old one', async () => {
    const site = await newSite('elig-renew-refused');
    const oldId = await insertRow(site, certPem('ov', `old.${site.orgId}`), true);
    const attempt = renewCertificate(
      site.instanceId,
      oldId,
      { pem: certPem('noO', `new.${site.orgId}`) },
      site.email,
      ip,
      false,
    );
    await expect(attempt).rejects.toMatchObject({
      message: 'CERT_NOT_OV',
      details: { certificateId: oldId },
    });
    await expect(
      renewCertificate(
        site.instanceId,
        oldId,
        { pem: certPem('personal', site.orgId) },
        site.email,
        ip,
        false,
      ),
    ).rejects.toThrow('CERT_PERSONAL');
    expect(await row(oldId)).toMatchObject({ publish_in_allowlist: 1 });
    expect(await db('certificates').where({ organization_id: site.orgId })).toHaveLength(1);
  });

  it('stores an ineligible successor of a login-only certificate as login-only', async () => {
    const site = await newSite('elig-renew-ineligible');
    const oldId = await insertRow(site, certPem('noO', `old.${site.orgId}`), false);
    const dto = await renewCertificate(
      site.instanceId,
      oldId,
      { pem: certPem('noO', `new.${site.orgId}`) },
      site.email,
      ip,
      false,
    );
    expect(dto.publishInAllowlist).toBe(false);
    expect(dto.useForLogin).toBe(true);
    expect(dto.allowListIneligibleReason).toBe('NOT_OV');
  });

  it('keeps inheriting the flag for an OV successor', async () => {
    const site = await newSite('elig-renew-ov');
    const oldId = await insertRow(site, certPem('ov', `old.${site.orgId}`), true);
    const dto = await renewCertificate(
      site.instanceId,
      oldId,
      { pem: certPem('ov', `new.${site.orgId}`) },
      site.email,
      ip,
      false,
    );
    expect(dto.publishInAllowlist).toBe(true);
    expect(dto.allowListIneligibleReason).toBeNull();
  });

  it('does not publish an OV successor of an unpublished certificate', async () => {
    const site = await newSite('elig-renew-unpublished');
    const oldId = await insertRow(site, certPem('noO', `old.${site.orgId}`), false);
    const dto = await renewCertificate(
      site.instanceId,
      oldId,
      { pem: certPem('ov', `new.${site.orgId}`) },
      site.email,
      ip,
      false,
    );
    expect(dto.publishInAllowlist).toBe(false);
  });
});

describe('purpose change', () => {
  it('refuses publishing a certificate without O (CERT_NOT_OV)', async () => {
    const site = await newSite('elig-purpose-noo');
    const id = await insertRow(site, certPem('noO', `x.${site.orgId}`), false);
    await expect(
      updateCertificatePurpose(site.instanceId, id, { publishInAllowlist: true }, site.email, ip),
    ).rejects.toThrow('CERT_NOT_OV');
    expect((await row(id)).publish_in_allowlist).toBe(0);
  });

  it('refuses publishing a personal certificate (CERT_PERSONAL)', async () => {
    const site = await newSite('elig-purpose-personal');
    const id = await insertRow(site, certPem('personal', site.orgId), false);
    await expect(
      updateCertificatePurpose(site.instanceId, id, { publishInAllowlist: true }, site.email, ip),
    ).rejects.toThrow('CERT_PERSONAL');
  });

  it('allows switching publishing off for an already published ineligible certificate', async () => {
    const site = await newSite('elig-purpose-off');
    const id = await insertRow(site, certPem('noO', `x.${site.orgId}`), true);
    const dto = await updateCertificatePurpose(
      site.instanceId,
      id,
      { publishInAllowlist: false },
      site.email,
      ip,
    );
    expect(dto.publishInAllowlist).toBe(false);
  });

  it('allows switching a certificate back on that the last approval publishes (SHA-256)', async () => {
    const site = await newSite('elig-purpose-undo');
    const pem = certPem('noO', `legacy.${site.orgId}`);
    const id = await insertRow(site, pem, true);
    await approveWith(site, { certificates: [{ thumbprint: parseCertificate(pem).thumbprint }] });
    const off = await updateCertificatePurpose(
      site.instanceId,
      id,
      { publishInAllowlist: false },
      site.email,
      ip,
    );
    expect(off.publishInAllowlist).toBe(false);
    expect(off.publishedInApprovedAllowList).toBe(true);
    const on = await updateCertificatePurpose(
      site.instanceId,
      id,
      { publishInAllowlist: true },
      site.email,
      ip,
    );
    expect(on.publishInAllowlist).toBe(true);
  });

  it('also recognises an approved certificate by its SHA-512 allow-list thumbprint', async () => {
    const site = await newSite('elig-purpose-undo512');
    const pem = certPem('personal', site.orgId);
    const id = await insertRow(site, pem, false);
    await approveWith(site, {
      allowList: {
        version: 1,
        active: true,
        member: {
          identifier: site.orgId,
          thumbprints: [sha512FingerprintFromPem(pem).toUpperCase()],
          endpoints: [],
          affiliations: [],
        },
      },
    });
    const on = await updateCertificatePurpose(
      site.instanceId,
      id,
      { publishInAllowlist: true },
      site.email,
      ip,
    );
    expect(on.publishInAllowlist).toBe(true);
    expect(on.publishedInApprovedAllowList).toBe(true);
  });

  it('allows publishing an OV certificate and changing login for an ineligible one', async () => {
    const site = await newSite('elig-purpose-ok');
    const ovId = await insertRow(site, certPem('ov', `ov.${site.orgId}`), false);
    const noOId = await insertRow(site, certPem('noO', `x.${site.orgId}`), false);
    const ov = await updateCertificatePurpose(
      site.instanceId,
      ovId,
      { publishInAllowlist: true },
      site.email,
      ip,
    );
    expect(ov.publishInAllowlist).toBe(true);
    const login = await updateCertificatePurpose(
      site.instanceId,
      noOId,
      { useForLogin: false },
      site.email,
      ip,
    );
    expect(login.useForLogin).toBe(false);
  });
});

describe('approval submit', () => {
  it('refuses a request that newly publishes a certificate without O', async () => {
    const site = await newSite('elig-submit-new');
    await insertRow(site, certPem('ov', `ov.${site.orgId}`), true);
    await insertRow(site, certPem('noO', `x.${site.orgId}`), true);
    await expect(submitApproval(site.instanceId, site.email, ip, false)).rejects.toThrow(
      'CERT_NOT_OV',
    );
  });

  it('refuses a request that newly publishes a personal certificate', async () => {
    const site = await newSite('elig-submit-personal');
    await insertRow(site, certPem('ov', `ov.${site.orgId}`), true);
    await insertRow(site, certPem('personal', site.orgId), true);
    await expect(submitApproval(site.instanceId, site.email, ip, false)).rejects.toThrow(
      'CERT_PERSONAL',
    );
  });

  it('accepts an imported site whose approved snapshot has only SHA-512 thumbprints', async () => {
    const site = await newSite('elig-submit-import');
    await insertRow(site, certPem('ov', `ov.${site.orgId}`), true);
    const legacyPem = certPem('noO', `legacy.${site.orgId}`);
    await insertRow(site, legacyPem, true);
    await approveWith(site, {
      allowList: {
        version: 1,
        active: true,
        member: {
          identifier: site.orgId,
          thumbprints: [sha512FingerprintFromPem(legacyPem).toUpperCase()],
          endpoints: [],
          affiliations: [],
        },
      },
    });
    const request = await submitApproval(site.instanceId, site.email, ip, false);
    expect(request.status).toBe('PENDING');
  });

  it('names the certificate in the refusal', async () => {
    const site = await newSite('elig-submit-details');
    await insertRow(site, certPem('ov', `ov.${site.orgId}`), true);
    const id = await insertRow(site, certPem('noO', `x.${site.orgId}`), true);
    await expect(submitApproval(site.instanceId, site.email, ip, false)).rejects.toMatchObject({
      message: 'CERT_NOT_OV',
      details: { certificateId: id, subject: `x.${site.orgId}` },
    });
  });

  it('accepts an ineligible certificate that the last approval already published', async () => {
    const site = await newSite('elig-submit-legacy');
    await insertRow(site, certPem('ov', `ov.${site.orgId}`), true);
    const legacyPem = certPem('noO', `legacy.${site.orgId}`);
    await insertRow(site, legacyPem, true);
    await db('approval_requests').insert({
      id: uuidv4(),
      instance_id: site.instanceId,
      status: 'APPROVED',
      created_at: new Date(),
      submitted_at: new Date(),
      resolved_at: new Date(),
      snapshot_json: JSON.stringify({
        certificates: [{ thumbprint: parseCertificate(legacyPem).thumbprint }],
      }),
    });
    const request = await submitApproval(site.instanceId, site.email, ip, false);
    expect(request.status).toBe('PENDING');
  });
});

describe('already published ineligible certificates', () => {
  it('stay in the bundle (no filtering)', async () => {
    const site = await newSite('elig-bundle');
    const ovPem = certPem('ov', `ov.${site.orgId}`);
    const legacyPem = certPem('noO', `legacy.${site.orgId}`);
    await insertRow(site, ovPem, true);
    await insertRow(site, legacyPem, true);
    await approveWith(site, {
      certificates: [{ thumbprint: parseCertificate(legacyPem).thumbprint }],
    });
    const request = await submitApproval(site.instanceId, site.email, ip, false);
    await db('approval_requests')
      .where({ id: request.id })
      .update({ status: 'APPROVED', resolved_at: new Date(Date.now() + 1000) });
    const input = await loadAllowListInput();
    const member = input.members.find((m) => m.identifier === site.orgId);
    expect(member?.thumbprints).toContain(sha512FingerprintFromPem(legacyPem));
    expect(JSON.stringify(renderFullBundle(input))).toContain(sha512FingerprintFromPem(legacyPem));
  });
});
