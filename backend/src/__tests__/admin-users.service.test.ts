/**
 * admin-users.service.test.ts – Service-layer tests for the whitelist
 * lock/unlock state machine (no TOTP – that gating lives in the routes).
 * Exercises: listWhitelist (includes a seeded row), lockWhitelistEntry
 * (sets locked_at/locked_by/locked_reason) and unlockWhitelistEntry
 * (clears them). Also covers the CANNOT_LOCK_SELF and NOT_FOUND guards.
 * Dependencies: db/connection, admin-users.service
 */
import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import {
  listWhitelist,
  lockWhitelistEntry,
  unlockWhitelistEntry,
  AdminUsersError,
} from '../services/admin-users.service';

describe('admin-users.service – lock/unlock', () => {
  const target = `lock-target-${Date.now()}@example.de`;
  const actor = `lock-actor-${Date.now()}@imi.uni-muenster.de`;

  beforeAll(async () => {
    await db('email_whitelist').insert({
      id: uuidv4(),
      email: target,
      created_by: 'test',
      created_at: new Date(),
    });
  });

  afterAll(async () => {
    try {
      await db('audit_logs').whereIn('resource_id', [target]).del();
    } finally {
      await db('email_whitelist').where({ email: target }).del();
    }
  });

  it('listWhitelist includes the seeded row, initially unlocked and not admin', async () => {
    const rows = await listWhitelist();
    const row = rows.find((r) => r.email === target);
    expect(row).toBeDefined();
    expect(row!.locked_at).toBeNull();
    expect(row!.is_admin).toBe(false);
  });

  it('lockWhitelistEntry sets locked_at / locked_by / locked_reason', async () => {
    await lockWhitelistEntry(target, actor, 'security review');
    const dbRow = await db('email_whitelist').where({ email: target }).first();
    expect(dbRow.locked_at).not.toBeNull();
    expect(dbRow.locked_by).toBe(actor);
    expect(dbRow.locked_reason).toBe('security review');

    const listed = await listWhitelist();
    const row = listed.find((r) => r.email === target);
    expect(row!.locked_at).not.toBeNull();
  });

  it('unlockWhitelistEntry clears locked_at / locked_by / locked_reason', async () => {
    await unlockWhitelistEntry(target, actor);
    const dbRow = await db('email_whitelist').where({ email: target }).first();
    expect(dbRow.locked_at).toBeNull();
    expect(dbRow.locked_by).toBeNull();
    expect(dbRow.locked_reason).toBeNull();
  });

  it('rejects locking your own account (CANNOT_LOCK_SELF)', async () => {
    await expect(lockWhitelistEntry(target, target, 'x')).rejects.toThrow(AdminUsersError);
    await expect(lockWhitelistEntry(target, target, 'x')).rejects.toMatchObject({
      code: 'CANNOT_LOCK_SELF',
    });
  });

  it('rejects locking an email that is not in the whitelist (NOT_FOUND)', async () => {
    const missing = `missing-${uuidv4()}@example.de`;
    await expect(lockWhitelistEntry(missing, actor, 'x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('admin-users.service – listWhitelist organizations', () => {
  const sfx = Date.now();
  const owner = `Owner-${sfx}@example.de`;
  const noInstances = `noinst-${sfx}@example.de`;
  const noUser = `nouser-${sfx}@example.de`;
  const userId = uuidv4();
  const noInstUserId = uuidv4();
  const instIds = [uuidv4(), uuidv4(), uuidv4()];
  const orgIds = [`b-org-${sfx}.de`, `a-org-${sfx}.de`, `gone-org-${sfx}.de`];

  const orgRow = (identifier: string, instanceId: string, name: string) => ({
    identifier,
    instance_id: instanceId,
    name,
    active: 1,
    email: 'o@example.de',
    address_line: 'x',
    postal_code: '0',
    city: 'Muenster',
    country_code: 'DE',
    created_at: new Date(),
    updated_at: new Date(),
  });

  beforeAll(async () => {
    await db('email_whitelist').insert(
      [owner, noInstances, noUser].map((email) => ({
        id: uuidv4(),
        email: email.toLowerCase(),
        created_by: 'test',
        created_at: new Date(),
      })),
    );
    await db('users').insert([
      { id: userId, email: owner.toLowerCase(), totp_enabled: false, created_at: new Date() },
      { id: noInstUserId, email: noInstances, totp_enabled: false, created_at: new Date() },
    ]);
    await db('instances').insert([
      { id: instIds[0], user_id: userId, label: `i0-${sfx}`, created_at: new Date() },
      {
        id: instIds[1],
        user_id: userId,
        label: `i1-${sfx}`,
        created_at: new Date(),
        archived_at: new Date(),
      },
      {
        id: instIds[2],
        user_id: userId,
        label: `i2-${sfx}`,
        created_at: new Date(),
        removed_at: new Date(),
      },
    ]);
    await db('organizations').insert([
      orgRow(orgIds[0], instIds[0], 'Beta Klinik'),
      orgRow(orgIds[1], instIds[1], 'Alpha Klinik'),
      orgRow(orgIds[2], instIds[2], 'Removed Klinik'),
    ]);
  });

  afterAll(async () => {
    try {
      await db('organizations').whereIn('identifier', orgIds).del();
    } finally {
      await db('instances').whereIn('id', instIds).del();
      await db('users').whereIn('id', [userId, noInstUserId]).del();
      await db('email_whitelist')
        .whereIn(
          'email',
          [owner, noInstances, noUser].map((e) => e.toLowerCase()),
        )
        .del();
    }
  });

  it('lists identifier and name of owned organizations, ordered, skipping removed instances', async () => {
    const row = (await listWhitelist()).find((r) => r.email === owner.toLowerCase());
    expect(row!.organizations).toEqual([
      { identifier: orgIds[1], name: 'Alpha Klinik' },
      { identifier: orgIds[0], name: 'Beta Klinik' },
    ]);
  });

  it('returns an empty list for a user without instances and for an e-mail without users row', async () => {
    const rows = await listWhitelist();
    expect(rows.find((r) => r.email === noInstances)!.organizations).toEqual([]);
    expect(rows.find((r) => r.email === noUser)!.organizations).toEqual([]);
  });
});
