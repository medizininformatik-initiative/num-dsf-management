/**
 * secondary-recipients.test.ts – withSecondaryAddresses: adds only verified second addresses,
 * once, case-insensitively; leaves other recipients alone; returns the original list when the
 * lookup throws. Real DB.
 * Dependencies: db, lib/secondaryRecipients
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { withSecondaryAddresses } from '../lib/secondaryRecipients';

const SUFFIX = uuidv4().slice(0, 8);
const A = `rcpt-a-${SUFFIX}@site-r.example.de`;
const B = `rcpt-b-${SUFFIX}@site-r.example.de`;
const C = `rcpt-c-${SUFFIX}@site-r.example.de`;
const SEC_A = `rcpt-sec-a-${SUFFIX}@func.example.de`;
const SEC_B = `rcpt-sec-b-${SUFFIX}@func.example.de`;

beforeAll(async () => {
  await db('admin_secondary_emails').insert([
    { email: A, secondary_email: SEC_A, verified_at: new Date() },
    { email: B, secondary_email: SEC_B, verified_at: null },
  ]);
});

afterAll(async () => {
  await db('admin_secondary_emails').whereIn('email', [A, B]).del();
  await db.destroy();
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
