/**
 * onboarding-buffer-guard.test.ts – The onboarding upload parsers refuse anything that is not a
 * Buffer (e.g. a parsed JSON object or a string) with UNSUPPORTED_FORMAT. No database.
 * Dependencies: services/onboarding.service (db, audit, admin and login-certificate modules mocked)
 */
jest.mock('../db/connection', () => ({ db: jest.fn() }));
jest.mock('../services/audit.service', () => ({ writeAuditLog: jest.fn() }));
jest.mock('../lib/isAdmin', () => ({ isAdminEmail: jest.fn() }));
jest.mock('../services/org-login-certificates.service', () => ({}));

import {
  isXlsxUpload,
  parseOnboardingFile,
  parseOnboardingXlsx,
} from '../services/onboarding.service';

const notBuffer = { length: 3 } as unknown as Buffer;

describe('onboarding parsers: non-buffer upload', () => {
  it('parseOnboardingFile throws UNSUPPORTED_FORMAT', () => {
    expect(() => parseOnboardingFile(notBuffer, 'application/json')).toThrow('UNSUPPORTED_FORMAT');
  });

  it('parseOnboardingXlsx rejects with UNSUPPORTED_FORMAT', async () => {
    await expect(parseOnboardingXlsx(notBuffer)).rejects.toThrow('UNSUPPORTED_FORMAT');
  });

  it('isXlsxUpload throws UNSUPPORTED_FORMAT', () => {
    expect(() => isXlsxUpload(notBuffer, undefined)).toThrow('UNSUPPORTED_FORMAT');
  });

  it('still accepts a real buffer', () => {
    expect(isXlsxUpload(Buffer.from([0x50, 0x4b, 0x03, 0x04]), undefined)).toBe(true);
  });
});
