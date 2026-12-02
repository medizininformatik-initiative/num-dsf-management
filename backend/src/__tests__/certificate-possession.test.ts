/**
 * certificate-possession.test.ts – Proof of key possession without a database: a mismatching
 * thumbprint is refused before anything is written, a match stamps the row and audits it, and the
 * login-time marking never throws.
 * Dependencies: services/certificate-possession.service (db, audit and certificate list mocked)
 */
const update = jest.fn();
const whereRaw = jest.fn();
const whereIn = jest.fn();
const orgWhere = jest.fn();
let rows: Record<string, Record<string, unknown> | undefined> = {};

jest.mock('../db/connection', () => ({
  db: jest.fn((table: string) => ({
    where: () => ({ first: async () => rows[table], update }),
    select: () => ({
      where: (...args: unknown[]) => {
        orgWhere(...args);
        return 'ORG_SUBQUERY';
      },
    }),
    whereRaw: (...args: unknown[]) => {
      whereRaw(...args);
      return {
        whereIn: (...a: unknown[]) => {
          whereIn(...a);
          return { update };
        },
      };
    },
  })),
}));
const writeAuditLog = jest.fn().mockResolvedValue(undefined);
jest.mock('../services/audit.service', () => ({ writeAuditLog: (e: unknown) => writeAuditLog(e) }));
jest.mock('../services/certificate.service', () => ({
  getCertificates: async () => [{ id: 'c1', possessionVerifiedAt: '2026-01-01T00:00:00.000Z' }],
}));

import {
  markPossessionByThumbprint,
  verifyPossession,
} from '../services/certificate-possession.service';

beforeEach(() => {
  update.mockReset().mockResolvedValue(1);
  whereRaw.mockReset();
  whereIn.mockReset();
  orgWhere.mockReset();
  writeAuditLog.mockClear();
  rows = {
    organizations: { identifier: 'ukm.de' },
    certificates: { id: 'c1', thumbprint: 'AB12' },
  };
});

describe('verifyPossession', () => {
  it('refuses another certificate and writes nothing', async () => {
    await expect(verifyPossession('i1', 'c1', 'cd34', 'a@b.de', '1.1.1.1')).rejects.toThrow(
      'CLIENT_CERTIFICATE_MISMATCH',
    );
    expect(update).not.toHaveBeenCalled();
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('stamps the row (thumbprints compare case-insensitively) and audits it', async () => {
    const row = await verifyPossession('i1', 'c1', 'ab12', 'a@b.de', '1.1.1.1');
    expect(update).toHaveBeenCalledWith({ possession_verified_at: expect.any(Date) });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceType: 'CERTIFICATE',
        resourceId: 'c1',
        diffJson: expect.objectContaining({ action: 'certificate_possession_verified' }),
      }),
    );
    expect(row.possessionVerifiedAt).toBe('2026-01-01T00:00:00.000Z');
  });

  it('reports an unknown certificate', async () => {
    rows.certificates = undefined;
    await expect(verifyPossession('i1', 'c9', 'ab12', 'a@b.de', 'ip')).rejects.toThrow(
      'CERTIFICATE_NOT_FOUND',
    );
  });
});

describe('markPossessionByThumbprint', () => {
  it('updates only the login organization rows with that thumbprint, lower-cased', async () => {
    await markPossessionByThumbprint('AB12', 'i1');
    expect(whereRaw).toHaveBeenCalledWith('LOWER(thumbprint) = ?', ['ab12']);
    expect(orgWhere).toHaveBeenCalledWith({ instance_id: 'i1' });
    expect(whereIn).toHaveBeenCalledWith('organization_id', 'ORG_SUBQUERY');
    expect(update).toHaveBeenCalledWith({ possession_verified_at: expect.any(Date) });
  });

  it('never throws when the database fails', async () => {
    update.mockRejectedValue(new Error('db down'));
    await expect(markPossessionByThumbprint('ab12', 'i1')).resolves.toBeUndefined();
  });
});
