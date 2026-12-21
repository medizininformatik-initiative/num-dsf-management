/**
 * certRuleError.ts – The error thrown when a certificate may not be published in the allow list
 * (CERT_NOT_OV / CERT_PERSONAL). `message` stays the bare code (callers match on it); the readable
 * English text and the certificate it concerns travel in `userMessage` / `details`, which
 * sanitizeError returns to the client (the frontend translates by code).
 * Dependencies: lib/certOv (type only)
 */
import type { AllowListIneligibleReason } from './certOv';

export type CertRuleCode = 'CERT_NOT_OV' | 'CERT_PERSONAL';

export type CertRuleContext = 'purpose' | 'renewal' | 'submit';

export interface CertRuleDetails {
  certificateId?: string;
  /** Subject / CN of the certificate, as stored. */
  subject?: string;
}

export class CertRuleError extends Error {
  readonly code: CertRuleCode;
  readonly userMessage: string;
  readonly details: CertRuleDetails;

  constructor(
    reason: AllowListIneligibleReason,
    context: CertRuleContext,
    details: CertRuleDetails = {},
  ) {
    const code: CertRuleCode = reason === 'PERSONAL' ? 'CERT_PERSONAL' : 'CERT_NOT_OV';
    super(code);
    this.name = 'CertRuleError';
    this.code = code;
    this.details = details;
    const what =
      reason === 'PERSONAL'
        ? 'is a personal certificate'
        : 'is not an OV certificate (it needs an organization and a country in its subject)';
    const subject = details.subject ? ` "${details.subject}"` : '';
    if (context === 'renewal') {
      this.userMessage = `The new certificate${subject} ${what}. A renewal of a certificate that is published in the allow list needs an OV server certificate; the current certificate stays published until it expires.`;
    } else if (context === 'submit') {
      this.userMessage = `The certificate${subject} ${what} and cannot be newly published in the allow list. Untick "Publish in allow list" for it or replace it with an OV server certificate.`;
    } else {
      this.userMessage = `The certificate${subject} ${what}; only OV server certificates can be published in the allow list.`;
    }
  }
}
