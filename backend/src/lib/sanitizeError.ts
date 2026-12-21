/**
 * sanitizeError.ts – Sanitize error messages for API responses
 * Prevents leaking internal error details to clients.
 * Only whitelisted business error codes are passed through.
 */

import { CertRuleError, type CertRuleDetails } from './certRuleError';

const KNOWN_ERROR_CODES = new Set([
  'NOT_FOUND',
  'ALREADY_EXISTS',
  'PRIVATE_KEY_REJECTED',
  'INVALID_STATUS',
  'REQUEST_NOT_FOUND',
  'ALREADY_RESOLVED',
  'INVALID_TOTP',
  'INVALID_OTP',
  'NOT_WHITELISTED',
  'USER_NOT_FOUND',
  'TOTP_NOT_INITIALIZED',
  'INVALID_TOKEN_PURPOSE',
  'INVALID_TOTP_CODE',
  'INVALID_REFRESH_TOKEN',
  'CONFLICT',
  'ENDPOINT_NOT_FOUND',
  'CONTACT_NOT_FOUND',
  'MEMBERSHIP_NOT_FOUND',
  'ORGANIZATION_NOT_FOUND',
  'CERTIFICATE_NOT_FOUND',
  'INVALID_TYPE',
  'INVALID_ROLES',
  'APPROVAL_ALREADY_PENDING',
  'INSTANCE_REMOVED',
  'NO_PUBLISHED_CERTIFICATE',
  'NO_CERTIFICATE',
  'ALREADY_DECIDED',
  'IDENTIFIER_IMMUTABLE',
  'CA_BLACKLISTED',
  'CA_NOT_WHITELISTED',
  'CERT_REGISTERED_ELSEWHERE',
  'CERT_BLOCKED',
  'CERT_NOT_OV',
  'CERT_PERSONAL',
  'CA_WHITELISTED',
  'INVALID_PEM',
  'CA_CERTIFICATE_REJECTED',
  'BUNDLE_CORRUPT',
]);

export function sanitizeError(err: unknown): {
  code: string;
  message: string;
  details?: CertRuleDetails;
} {
  // A certificate-rule refusal carries a readable message and the certificate it concerns.
  if (err instanceof CertRuleError) {
    return { code: err.code, message: err.userMessage, details: err.details };
  }
  const msg = err instanceof Error ? err.message : '';
  if (KNOWN_ERROR_CODES.has(msg)) {
    return { code: msg, message: msg };
  }
  return { code: 'OPERATION_FAILED', message: 'Operation failed' };
}
