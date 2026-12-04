/**
 * admin-account-mails.test.ts – Mails for admin certificates (added), whitelist
 * lock / unlock / removal (person, plus the other admins for an admin target),
 * the target of a promotion request, and the server-CLI TOTP reset. All mails
 * are fire-and-forget: a rejecting transport never fails the operation.
 * Dependencies: db, admin-certificates / admin-cert-requests / admin-users /
 * admin-promotions services, scripts/admin-cert, notification.service (mocked)
 */
jest.mock('../services/totp.service', () => ({
  ...jest.requireActual('../services/totp.service'),
  verifyTotpCode: jest.fn().mockResolvedValue(true),
}));
jest.mock('../services/notification.service', () => ({
  ...jest.requireActual('../services/notification.service'),
  sendAdminCertChangedEmail: jest.fn().mockResolvedValue(undefined),
  sendAccountNoticeEmail: jest.fn().mockResolvedValue(undefined),
  sendAdminPromotionTargetEmail: jest.fn().mockResolvedValue(undefined),
  sendAdminPromotionRequestedEmail: jest.fn().mockResolvedValue(undefined),
  sendAdminCertRequestEmail: jest.fn().mockResolvedValue(undefined),
}));

import { v4 as uuidv4 } from 'uuid';
import { db } from '../db/connection';
import { signGrant } from '../lib/adminGrants';
import { makeCertPem } from './helpers/allowListSites';
import { addAdminCertificate } from '../services/admin-certificates.service';
import { createRequest, approveRequest } from '../services/admin-cert-requests.service';
import {
  lockWhitelistEntry,
  unlockWhitelistEntry,
  removeFromWhitelist,
} from '../services/admin-users.service';
import { createPromotionRequest } from '../services/admin-promotions.service';
import { runTotpReset } from '../scripts/admin-cert';
import * as notification from '../services/notification.service';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const A = `am-a-${sfx}@site-a-${sfx}.example.de`;
const B = `am-b-${sfx}@site-b-${sfx}.example.de`;
const C = `am-c-${sfx}@site-c-${sfx}.example.de`;
const D = `am-d-${sfx}@site-d-${sfx}.example.de`;
const P = `am-p-${sfx}@site-p-${sfx}.example.de`;
const P2 = `am-p2-${sfx}@site-p-${sfx}.example.de`;
const B2 = `am-b2-${sfx}@site-b2-${sfx}.example.de`;
const admins = [A, B, C, D, B2];

const certChanged = notification.sendAdminCertChangedEmail as jest.Mock;
const accountNotice = notification.sendAccountNoticeEmail as jest.Mock;
const promoTarget = notification.sendAdminPromotionTargetEmail as jest.Mock;

async function grant(email: string): Promise<void> {
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(email, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
}

/** Poll until `fn` is true (mails are sent after the call returned). */
async function until(fn: () => boolean): Promise<void> {
  for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 20));
  expect(fn()).toBe(true);
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 150));

const noticeCalls = (event: string, audience: string): unknown[][] =>
  accountNotice.mock.calls.filter((c) => c[1].event === event && c[1].audience === audience);

beforeAll(async () => {
  for (const e of admins) await grant(e);
  for (const e of [P, P2, ...admins]) {
    await db('email_whitelist').insert({
      id: uuidv4(),
      email: e,
      created_by: 'test',
      created_at: new Date(),
    });
  }
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

beforeEach(() => {
  certChanged.mockClear().mockResolvedValue(undefined);
  accountNotice.mockClear().mockResolvedValue(undefined);
  promoTarget.mockClear().mockResolvedValue(undefined);
});

afterAll(async () => {
  jest.restoreAllMocks();
  const all = [P, P2, ...admins];
  await db('admin_cert_requests').whereIn('target_email', all).del();
  await db('admin_cert_fingerprints').whereIn('email', all).del();
  await db('admin_promotion_requests').whereIn('target_email', all).del();
  await db('audit_logs').whereIn('resource_id', all).del();
  await db('audit_logs').whereIn('user_email', all).del();
  await db('admin_grants').whereIn('email', all).del();
  await db('email_whitelist').whereIn('email', all).del();
});

describe('admin certificate added', () => {
  it('self add mails the admin and every other admin', async () => {
    await addAdminCertificate({
      email: A,
      pem: makeCertPem(`am.self.${sfx}`),
      actor: A,
      ip: '127.0.0.1',
      self: true,
    });
    await until(() => certChanged.mock.calls.length >= 2);
    const toTarget = certChanged.mock.calls.filter((c) => c[0] === A);
    expect(toTarget).toHaveLength(1);
    expect(toTarget[0][1]).toMatchObject({ change: 'add', byAdmin: A });
    expect(toTarget[0][1].targetEmail).toBeUndefined();
    const toOthers = certChanged.mock.calls.filter((c) => c[0] === B);
    expect(toOthers).toHaveLength(1);
    expect(toOthers[0][1]).toMatchObject({ change: 'add', byAdmin: A, targetEmail: A });
  });

  it('server-cli add names server-cli as actor', async () => {
    await addAdminCertificate({
      email: B,
      pem: makeCertPem(`am.cli.${sfx}`),
      actor: 'server-cli',
      ip: 'server-cli',
      self: false,
    });
    await until(() => certChanged.mock.calls.length >= 2);
    expect(certChanged.mock.calls.every((c) => c[1].byAdmin === 'server-cli')).toBe(true);
    expect(certChanged.mock.calls.some((c) => c[0] === B && !c[1].targetEmail)).toBe(true);
  });

  it('an approved certificate request sends the add mails with the approver', async () => {
    const req = await createRequest({
      targetEmail: C,
      pem: makeCertPem(`am.req.${sfx}`),
      requestedBy: A,
      ip: '127.0.0.1',
    });
    certChanged.mockClear();
    await approveRequest(req.id, B, '127.0.0.1');
    await until(() => certChanged.mock.calls.length >= 2);
    const toTarget = certChanged.mock.calls.filter((c) => c[0] === C);
    expect(toTarget[0][1]).toMatchObject({ change: 'add', byAdmin: B });
    expect(certChanged.mock.calls.some((c) => c[0] === A && c[1].targetEmail === C)).toBe(true);
  });

  it('resolves only after the add mails went out (the CLI exits right after)', async () => {
    let finished = 0;
    certChanged.mockClear();
    certChanged.mockImplementation(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            finished += 1;
            resolve();
          }, 30),
        ),
    );
    await addAdminCertificate({
      email: C,
      pem: makeCertPem(`am.wait.${sfx}`),
      actor: 'server-cli',
      ip: 'server-cli',
      self: false,
    });
    expect(certChanged.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(finished).toBe(certChanged.mock.calls.length);
  });

  it('a rejecting mail does not fail the add', async () => {
    certChanged.mockRejectedValue(new Error('smtp down'));
    await expect(
      addAdminCertificate({
        email: D,
        pem: makeCertPem(`am.rej.${sfx}`),
        actor: D,
        ip: '127.0.0.1',
        self: true,
      }),
    ).resolves.toBeTruthy();
  });
});

describe('whitelist lock / unlock / removal', () => {
  it('locking a plain user mails only that user', async () => {
    await lockWhitelistEntry(P, A, 'review');
    await until(() => noticeCalls('locked', 'target').length === 1);
    await settle();
    const call = noticeCalls('locked', 'target')[0];
    expect(call[0]).toEqual([P]);
    expect(call[1]).toMatchObject({ targetEmail: P, byAdmin: A });
    expect(noticeCalls('locked', 'admins')).toHaveLength(0);
  });

  it('unlocking a plain user mails only that user', async () => {
    await unlockWhitelistEntry(P, A);
    await until(() => noticeCalls('unlocked', 'target').length === 1);
    await settle();
    expect(noticeCalls('unlocked', 'target')[0][0]).toEqual([P]);
    expect(noticeCalls('unlocked', 'admins')).toHaveLength(0);
  });

  it('locking an admin mails the admin and the other admins', async () => {
    await lockWhitelistEntry(B2, A, 'review');
    await until(() => noticeCalls('locked', 'admins').length === 1);
    expect(noticeCalls('locked', 'target')[0][0]).toEqual([B2]);
    const adminMail = noticeCalls('locked', 'admins')[0];
    expect(adminMail[0]).toContain(A);
    expect(adminMail[0]).not.toContain(B2);
    expect(adminMail[1]).toMatchObject({ targetEmail: B2, byAdmin: A });
  });

  it('unlocking an admin mails the admin and the other admins', async () => {
    await unlockWhitelistEntry(B2, A);
    await until(() => noticeCalls('unlocked', 'admins').length === 1);
    expect(noticeCalls('unlocked', 'target')[0][0]).toEqual([B2]);
    expect(noticeCalls('unlocked', 'admins')[0][0]).not.toContain(B2);
  });

  it('removing a plain user mails only that user', async () => {
    await removeFromWhitelist(P2, A);
    await until(() => noticeCalls('removed', 'target').length === 1);
    await settle();
    expect(noticeCalls('removed', 'target')[0][0]).toEqual([P2]);
    expect(noticeCalls('removed', 'admins')).toHaveLength(0);
  });

  it('removing an admin mails the admin and the others (was admin captured before the grant goes)', async () => {
    await removeFromWhitelist(B2, A);
    await until(() => noticeCalls('removed', 'admins').length === 1);
    expect(noticeCalls('removed', 'target')[0][0]).toEqual([B2]);
    const adminMail = noticeCalls('removed', 'admins')[0];
    expect(adminMail[0]).toContain(A);
    expect(adminMail[0]).not.toContain(B2);
  });

  it('a sender that throws synchronously does not fail the whitelist change', async () => {
    accountNotice.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(lockWhitelistEntry(P, A, 'x')).resolves.toBeUndefined();
    await expect(unlockWhitelistEntry(P, A)).resolves.toBeUndefined();
  });

  it('a rejecting mail does not fail lock, unlock or removal', async () => {
    accountNotice.mockRejectedValue(new Error('smtp down'));
    await expect(lockWhitelistEntry(P, A, 'x')).resolves.toBeUndefined();
    await expect(unlockWhitelistEntry(P, A)).resolves.toBeUndefined();
    await expect(removeFromWhitelist(P, A)).resolves.toBeUndefined();
  });
});

describe('promotion request target mail', () => {
  it('mails the target once; a rejecting mail does not fail the request', async () => {
    await createPromotionRequest(P2, A).catch(() => undefined);
    // P2 was removed above; re-add and request.
    await db('email_whitelist').insert({
      id: uuidv4(),
      email: P2,
      created_by: 'test',
      created_at: new Date(),
    });
    promoTarget.mockClear();
    await createPromotionRequest(P2, A);
    await until(() => promoTarget.mock.calls.length === 1);
    expect(promoTarget).toHaveBeenCalledWith(P2, A);
    expect(
      (notification.sendAdminPromotionRequestedEmail as jest.Mock).mock.calls.length,
    ).toBeGreaterThan(0);
  });

  it('survives a rejecting target mail', async () => {
    await db('admin_promotion_requests').where({ target_email: P2 }).del();
    promoTarget.mockRejectedValue(new Error('smtp down'));
    await expect(createPromotionRequest(P2, A)).resolves.toHaveProperty('id');
  });
});

describe('CLI TOTP reset mail', () => {
  const cliAdmin = `am-cli-${sfx}@site-cli-${sfx}.example.de`;
  beforeAll(async () => {
    await grant(cliAdmin);
    await db('users').insert({
      id: uuidv4(),
      email: cliAdmin,
      totp_enabled: true,
      created_at: new Date(),
    });
  });
  afterAll(async () => {
    await db('audit_logs').where({ resource_id: cliAdmin }).del();
    await db('admin_grants').where({ email: cliAdmin }).del();
    await db('users').where({ email: cliAdmin }).del();
  });

  it('sends nothing without --yes', async () => {
    expect(await runTotpReset(cliAdmin, false)).toBe(2);
    expect(accountNotice).not.toHaveBeenCalled();
  });

  it('mails the admin as server-cli', async () => {
    expect(await runTotpReset(cliAdmin, true)).toBe(0);
    expect(accountNotice).toHaveBeenCalledWith(
      [cliAdmin],
      expect.objectContaining({
        event: 'totp_reset',
        audience: 'target',
        targetEmail: cliAdmin,
        byAdmin: 'server-cli',
      }),
    );
  });

  it('still returns 0 when the mail rejects', async () => {
    accountNotice.mockRejectedValue(new Error('smtp down'));
    expect(await runTotpReset(cliAdmin, true)).toBe(0);
  });
});
