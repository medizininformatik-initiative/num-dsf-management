/**
 * admin-users-secondary-email.test.ts – a second e-mail address must not outlive the admin:
 * demoting or removing the admin deletes it, a re-added address starts without it, and the
 * whitelist refuses an address that is some admin's second address. Real DB and Redis; the
 * quorum is satisfied by two extra seeded admins from two other sites.
 * Dependencies: db, redis.service, adminGrants (signGrant), admin-users.service,
 * lib/secondaryRecipients
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { redis } from '../services/redis.service';
import { signGrant } from '../lib/adminGrants';
import { addToWhitelist, demoteAdmin, removeFromWhitelist } from '../services/admin-users.service';
import { withSecondaryAddresses } from '../lib/secondaryRecipients';
import * as secondaryEmailService from '../services/admin-secondary-email.service';

const SUFFIX = uuidv4().slice(0, 8);
const ACTOR = `adm-actor-${SUFFIX}@site-q1-${SUFFIX}.example.de`;
const OTHER = `adm-other-${SUFFIX}@site-q2-${SUFFIX}.example.de`;
const DEMOTE = `adm-demote-${SUFFIX}@site-q3-${SUFFIX}.example.de`;
const REMOVE = `adm-remove-${SUFFIX}@site-q4-${SUFFIX}.example.de`;
const SEC_D = `adm-sec-d-${SUFFIX}@func.example.de`;
const SEC_R = `adm-sec-r-${SUFFIX}@func.example.de`;
const DEMOTE_FAIL = `adm-demote-f-${SUFFIX}@site-q5-${SUFFIX}.example.de`;
const REMOVE_FAIL = `adm-remove-f-${SUFFIX}@site-q6-${SUFFIX}.example.de`;
const ALL = [ACTOR, OTHER, DEMOTE, REMOVE, DEMOTE_FAIL, REMOVE_FAIL];

async function seedAdmin(email: string): Promise<void> {
  await db('email_whitelist').insert({
    id: uuidv4(),
    email,
    created_by: 'test',
    created_at: new Date(),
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
  for (const e of ALL) await seedAdmin(e);
});

afterAll(async () => {
  await db('admin_secondary_emails').whereIn('email', ALL).del();
  await db('audit_logs').whereIn('resource_id', ALL).del();
  await db('admin_grants').whereIn('email', ALL).del();
  await db('email_whitelist').whereIn('email', ALL).del();
  await db.destroy();
  redis.disconnect();
});

describe('second address and admin lifecycle', () => {
  it('demotion deletes the second address, so it no longer receives mail', async () => {
    await db('admin_secondary_emails').insert({
      email: DEMOTE,
      secondary_email: SEC_D,
      verified_at: new Date(),
    });
    expect(await withSecondaryAddresses([DEMOTE])).toEqual([DEMOTE, SEC_D]);
    await demoteAdmin(DEMOTE, ACTOR);
    expect(await db('admin_secondary_emails').where({ email: DEMOTE }).first()).toBeUndefined();
    expect(await withSecondaryAddresses([DEMOTE])).toEqual([DEMOTE]);
  });

  it('removal deletes it and a re-added address starts without it', async () => {
    await db('admin_secondary_emails').insert({
      email: REMOVE,
      secondary_email: SEC_R,
      verified_at: new Date(),
    });
    await removeFromWhitelist(REMOVE, ACTOR);
    expect(await db('admin_secondary_emails').where({ email: REMOVE }).first()).toBeUndefined();
    await addToWhitelist(REMOVE, ACTOR);
    expect(await withSecondaryAddresses([REMOVE])).toEqual([REMOVE]);
  });

  it("refuses to whitelist an address that is an admin's second address", async () => {
    await db('admin_secondary_emails').insert({
      email: OTHER,
      secondary_email: SEC_D,
      verified_at: null,
    });
    await expect(addToWhitelist(SEC_D.toUpperCase(), ACTOR)).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
    expect(await db('email_whitelist').where({ email: SEC_D }).first()).toBeUndefined();
  });

  describe('when the second-address cleanup throws', () => {
    afterEach(() => jest.restoreAllMocks());

    it('demotion still completes and is audited', async () => {
      jest
        .spyOn(secondaryEmailService, 'deleteSecondaryEmail')
        .mockRejectedValue(new Error('ER_NO_SUCH_TABLE'));
      await expect(demoteAdmin(DEMOTE_FAIL, ACTOR)).resolves.toBeUndefined();
      expect(await db('admin_grants').where({ email: DEMOTE_FAIL }).first()).toBeUndefined();
      const audit = await db('audit_logs')
        .where({ resource_id: DEMOTE_FAIL, operation: 'DELETE' })
        .first();
      expect(audit).toBeDefined();
    });

    it('removal still completes and is audited', async () => {
      jest
        .spyOn(secondaryEmailService, 'deleteSecondaryEmail')
        .mockRejectedValue(new Error('ER_NO_SUCH_TABLE'));
      await expect(removeFromWhitelist(REMOVE_FAIL, ACTOR)).resolves.toBeUndefined();
      expect(await db('email_whitelist').where({ email: REMOVE_FAIL }).first()).toBeUndefined();
      const audit = await db('audit_logs')
        .where({ resource_id: REMOVE_FAIL, operation: 'DELETE' })
        .first();
      expect(audit).toBeDefined();
    });
  });
});
