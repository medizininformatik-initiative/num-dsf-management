/**
 * certOv.ts – Whether a site certificate may be newly published in the allow list.
 * Eligible = OV (subject has a non-empty organizationName O AND a non-empty countryName C) and
 * not a personal certificate. Personal = the issuer CN contains "S/MIME" (case-insensitive), or
 * the certificate has no dNSName in its SAN and its subject CN is missing or not a DNS name.
 * An ineligible certificate may still log in; it is just never published. Pure; the PEM is never
 * returned or logged.
 * Dependencies: node:crypto
 */
import crypto from 'crypto';

export type AllowListIneligibleReason = 'NOT_OV' | 'PERSONAL';

export interface AllowListEligibility {
  eligible: boolean;
  reason: AllowListIneligibleReason | null;
}

const DNS_NAME = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** Value of the first non-blank `<attr>=` RDN line of a subject/issuer, or '' when absent. */
function attribute(dn: string, attr: string): string {
  const prefix = `${attr}=`;
  for (const rdn of dn.split('\n')) {
    if (!rdn.startsWith(prefix)) continue;
    // Node escapes special characters (a lone space reads as `\ `).
    const value = rdn.slice(prefix.length).replace(/\\/g, '').replace(/^"|"$/g, '').trim();
    if (value !== '') return value;
  }
  return '';
}

/** A host name: no spaces, no "@", at least one dot, only letters, digits, "-" and ".". */
function isDnsName(value: string): boolean {
  return DNS_NAME.test(value);
}

function isPersonal(cert: crypto.X509Certificate): boolean {
  if (attribute(cert.issuer, 'CN').toLowerCase().includes('s/mime')) return true;
  const hasDnsSan = (cert.subjectAltName ?? '')
    .split(',')
    .some((part) => part.trim().startsWith('DNS:'));
  if (hasDnsSan) return false;
  const cn = attribute(cert.subject, 'CN');
  return cn === '' || !isDnsName(cn);
}

/** Whether a PEM may be newly published in the allow list, and why not; unparseable = NOT_OV. */
export function allowListEligibility(pem: string): AllowListEligibility {
  try {
    const cert = new crypto.X509Certificate(pem);
    if (isPersonal(cert)) return { eligible: false, reason: 'PERSONAL' };
    if (attribute(cert.subject, 'O') === '' || attribute(cert.subject, 'C') === '') {
      return { eligible: false, reason: 'NOT_OV' };
    }
    return { eligible: true, reason: null };
  } catch {
    return { eligible: false, reason: 'NOT_OV' };
  }
}

/** True when the certificate subject has a non-empty O and a non-empty C. */
export function isOvCertificate(pem: string): boolean {
  try {
    const { subject } = new crypto.X509Certificate(pem);
    return attribute(subject, 'O') !== '' && attribute(subject, 'C') !== '';
  } catch {
    return false;
  }
}
