/**
 * secondary-recipients.test.ts – withSecondaryAddresses: adds only verified second addresses,
 * once, case-insensitively; leaves other recipients alone; returns the original list when the
 * lookup throws; ignores rows of addresses that are no longer (unlocked) admins. Real DB.
 * Dependencies: db, lib/secondaryRecipients
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { signGrant } from '../lib/adminGrants';
import { logger } from '../lib/logger';
import { withSecondaryAddresses } from '../lib/secondaryRecipients';

const SUFFIX = uuidv4().slice(0, 8);
const A = `rcpt-a-${SUFFIX}@site-r.example.de`;
const B = `rcpt-b-${SUFFIX}@site-r.example.de`;
const C = `rcpt-c-${SUFFIX}@site-r.example.de`;
const SEC_A = `rcpt-sec-a-${SUFFIX}@func.example.de`;
const SEC_B = `rcpt-sec-b-${SUFFIX}@func.example.de`;

const STALE = `rcpt-stale-${SUFFIX}@site-r.example.de`;
const SEC_STALE = `rcpt-sec-stale-${SUFFIX}@func.example.de`;
const LOCKED = `rcpt-locked-${SUFFIX}@site-r.example.de`;
const SEC_LOCKED = `rcpt-sec-locked-${SUFFIX}@func.example.de`;

async function seedAdmin(email: string, locked = false): Promise<void> {
  await db('email_whitelist').insert({
    id: uuidv4(),
    email,
    created_by: 'test',
    created_at: new Date(),
    ...(locked ? { locked_at: new Date(), locked_by: 'test', locked_reason: 'test' } : {}),
  });
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(email, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
}

beforeAll(async () => {
  await seedAdmin(A);
  await seedAdmin(B);
  await seedAdmin(LOCKED, true);
  await db('admin_secondary_emails').insert([
    { email: A, secondary_email: SEC_A, verified_at: new Date() },
    { email: B, secondary_email: SEC_B, verified_at: null },
    { email: STALE, secondary_email: SEC_STALE, verified_at: new Date() },
    { email: LOCKED, secondary_email: SEC_LOCKED, verified_at: new Date() },
  ]);
});

afterAll(async () => {
  await db('admin_secondary_emails').whereIn('email', [A, B, STALE, LOCKED]).del();
  await db('admin_grants').whereIn('email', [A, B, LOCKED]).del();
  await db('email_whitelist').whereIn('email', [A, B, LOCKED]).del();
  await db.destroy();
});

describe('withSecondaryAddresses with differing collations', () => {
  // Older databases hold tables with another collation than admin_secondary_emails; a
  // column-vs-column comparison would fail there and silently drop the second address.
  let original = '';

  beforeAll(async () => {
    const [rows] = (await db.raw(
      `SELECT COLLATION_NAME AS c FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admin_secondary_emails' AND COLUMN_NAME = 'email'`,
    )) as [Array<{ c: string }>];
    original = rows[0].c;
    const wl = (await db.raw(
      `SELECT COLLATION_NAME AS c FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_whitelist' AND COLUMN_NAME = 'email'`,
    )) as [Array<{ c: string }>];
    const other = wl[0][0].c === 'utf8mb4_unicode_ci' ? 'utf8mb4_0900_ai_ci' : 'utf8mb4_unicode_ci';
    await db.raw(
      `ALTER TABLE admin_secondary_emails CONVERT TO CHARACTER SET utf8mb4 COLLATE ${other}`,
    );
  });

  afterAll(async () => {
    await db.raw(
      `ALTER TABLE admin_secondary_emails CONVERT TO CHARACTER SET utf8mb4 COLLATE ${original}`,
    );
  });

  it('still expands to the verified secondary and logs no lookup failure', async () => {
    const warn = jest.spyOn(logger, 'warn');
    try {
      expect(await withSecondaryAddresses([A])).toEqual([A, SEC_A]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('withSecondaryAddresses', () => {
  it('adds exactly the one verified secondary, never an unverified one', async () => {
    expect(await withSecondaryAddresses([A, B, C])).toEqual([A, B, C, SEC_A]);
  });

  it('matches the primary case-insensitively and does not duplicate', async () => {
    expect(await withSecondaryAddresses([A.toUpperCase(), SEC_A.toUpperCase()])).toEqual([
      A.toUpperCase(),
      SEC_A.toUpperCase(),
    ]);
    expect(await withSecondaryAddresses(A.toUpperCase())).toEqual([A.toUpperCase(), SEC_A]);
  });

  it('ignores a stale row of an address that is no longer an admin (demoted or removed)', async () => {
    expect(await withSecondaryAddresses([STALE])).toEqual([STALE]);
  });

  it('ignores the secondary of a locked admin', async () => {
    expect(await withSecondaryAddresses([LOCKED])).toEqual([LOCKED]);
  });

  it('returns an empty list for an empty input', async () => {
    expect(await withSecondaryAddresses([])).toEqual([]);
  });

  it('returns the original recipients when the lookup throws', async () => {
    const spy = jest.spyOn(db.client, 'acquireConnection').mockRejectedValue(new Error('db down'));
    try {
      expect(await withSecondaryAddresses([A, C])).toEqual([A, C]);
    } finally {
      spy.mockRestore();
    }
  });
});
