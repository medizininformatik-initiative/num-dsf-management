/**
 * certOv.test.ts – allowListEligibility / isOvCertificate: OV (non-empty O and C) and not a
 * personal certificate (S/MIME issuer, or no DNS SAN and a CN that is no DNS name).
 * Dependencies: node-forge, lib/certOv
 */
import forge from 'node-forge';
import { allowListEligibility, isOvCertificate } from '../lib/certOv';

type Attr = { shortName: string; value: string };

interface Spec {
  subject: Attr[];
  issuer?: Attr[];
  sanDns?: string[];
  sanEmail?: string;
}

function pemWith(spec: Spec): string {
  const keys = forge.pki.rsa.generateKeyPair({ bits: 1024 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date('2024-01-01T00:00:00Z');
  cert.validity.notAfter = new Date('2035-01-01T00:00:00Z');
  cert.setSubject(spec.subject);
  cert.setIssuer(spec.issuer ?? spec.subject);
  const altNames = [
    ...(spec.sanDns ?? []).map((value) => ({ type: 2, value })),
    ...(spec.sanEmail ? [{ type: 1, value: spec.sanEmail }] : []),
  ];
  if (altNames.length > 0) cert.setExtensions([{ name: 'subjectAltName', altNames }]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}

const cn = (value: string): Attr => ({ shortName: 'CN', value });
const o: Attr = { shortName: 'O', value: 'Example Klinikum' };
const c: Attr = { shortName: 'C', value: 'DE' };
const host = 'dsf.example.de';

describe('isOvCertificate', () => {
  it('is true with O and C', () => {
    expect(isOvCertificate(pemWith({ subject: [c, o, cn(host)] }))).toBe(true);
  });

  it('is false with only a CN', () => {
    expect(isOvCertificate(pemWith({ subject: [cn(host)] }))).toBe(false);
  });

  it('is false with O but without C', () => {
    expect(isOvCertificate(pemWith({ subject: [o, cn(host)] }))).toBe(false);
  });

  it('is false with C but without O', () => {
    expect(isOvCertificate(pemWith({ subject: [c, cn(host)] }))).toBe(false);
  });

  it('is false when O is only whitespace', () => {
    expect(
      isOvCertificate(pemWith({ subject: [c, { shortName: 'O', value: ' ' }, cn(host)] })),
    ).toBe(false);
  });

  it('does not mistake OU for O', () => {
    expect(
      isOvCertificate(pemWith({ subject: [c, { shortName: 'OU', value: 'IT' }, cn(host)] })),
    ).toBe(false);
  });

  it('is false for text that is no certificate', () => {
    expect(isOvCertificate('not a certificate')).toBe(false);
  });
});

describe('allowListEligibility', () => {
  it('accepts an OV server certificate', () => {
    expect(allowListEligibility(pemWith({ subject: [c, o, cn(host)] }))).toEqual({
      eligible: true,
      reason: null,
    });
  });

  it('accepts an OV server certificate with a DNS SAN', () => {
    expect(
      allowListEligibility(pemWith({ subject: [c, o, cn(host)], sanDns: [host] })).eligible,
    ).toBe(true);
  });

  it('refuses a server certificate with a SAN but without O as NOT_OV', () => {
    expect(allowListEligibility(pemWith({ subject: [c, cn(host)], sanDns: [host] }))).toEqual({
      eligible: false,
      reason: 'NOT_OV',
    });
  });

  it('refuses a CN-only server certificate as NOT_OV', () => {
    expect(allowListEligibility(pemWith({ subject: [cn(host)] })).reason).toBe('NOT_OV');
  });

  it('refuses a personal S/MIME certificate that has O and C as PERSONAL', () => {
    const result = allowListEligibility(
      pemWith({
        subject: [c, o, cn('Erika Mustermann')],
        issuer: [c, cn('Example S/MIME CA 2024')],
        sanEmail: 'erika.mustermann@example.de',
      }),
    );
    expect(result).toEqual({ eligible: false, reason: 'PERSONAL' });
  });

  it('matches S/MIME in the issuer case-insensitively, even with a DNS-like CN', () => {
    const result = allowListEligibility(
      pemWith({ subject: [c, o, cn(host)], issuer: [cn('Example s/mime issuing CA')] }),
    );
    expect(result.reason).toBe('PERSONAL');
  });

  it('refuses a certificate without DNS SAN whose CN is a person name', () => {
    expect(allowListEligibility(pemWith({ subject: [c, o, cn('Erika Mustermann')] })).reason).toBe(
      'PERSONAL',
    );
  });

  it('refuses a certificate without DNS SAN whose CN is an e-mail address', () => {
    expect(allowListEligibility(pemWith({ subject: [c, o, cn('erika@example.de')] })).reason).toBe(
      'PERSONAL',
    );
  });

  it('refuses a certificate without DNS SAN and without CN', () => {
    expect(allowListEligibility(pemWith({ subject: [c, o] })).reason).toBe('PERSONAL');
  });

  it('keeps a certificate with a DNS SAN eligible although the CN is no DNS name', () => {
    expect(
      allowListEligibility(pemWith({ subject: [c, o, cn('DSF Server')], sanDns: [host] })).eligible,
    ).toBe(true);
  });
});
