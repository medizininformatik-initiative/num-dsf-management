/**
 * admin-totp-reset-requests.test.ts – Four-eyes reset of a colleague admin's
 * TOTP: request, approval by a third admin of another site (TOTP reset and
 * sessions ended once), first decision wins, target no longer an admin,
 * reject / cancel / 7-day expiry, listing, authorization, audit anomaly flags
 * and the one-pending-per-target unique key.
 * Dependencies: supertest, app, db, services/admin-totp-reset-requests, auditAnomalies
 */
jest.mock('../../services/totp.service', () => {
  const actual = jest.requireActual('../../services/totp.service');
  return {
    ...actual,
    resetTotp: jest.fn(actual.resetTotp),
    verifyTotpCode: jest.fn().mockResolvedValue(true),
  };
});
jest.mock('../../services/notification.service', () => ({
  ...jest.requireActual('../../services/notification.service'),
  sendTotpResetRequestEmail: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../services/auth.service', () => ({
  ...jest.requireActual('../../services/auth.service'),
  revokeAllSessions: jest.fn().mockResolvedValue(0),
}));

import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import { app } from '../../app';
import { db } from '../../db/connection';
import { getTestToken } from '../helpers/auth';
import { signGrant } from '../../lib/adminGrants';
import { sendTotpResetRequestEmail } from '../../services/notification.service';
import { revokeAllSessions } from '../../services/auth.service';
import { resetTotp } from '../../services/totp.service';
import { expireStaleRequests } from '../../services/admin-totp-reset-requests.service';
import { computeAnomalyFlags } from '../../services/auditAnomalies';

const sfx = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
const A = { email: `tr-a-${sfx}@site-a.example.de`, id: uuidv4() }; // requester
const B = { email: `tr-b-${sfx}@site-b.example.de`, id: uuidv4() }; // target
const C = { email: `tr-c-${sfx}@site-c.example.de`, id: uuidv4() }; // eligible approver
const D = { email: `tr-d-${sfx}@site-a.example.de`, id: uuidv4() }; // same site as A
const E = { email: `tr-e-${sfx}@site-d.example.de`, id: uuidv4() }; // second eligible approver
const PLAIN = { email: `tr-plain-${sfx}@example.de`, id: uuidv4() };
const all = [A, B, C, D, E, PLAIN];
const emails = all.map((u) => u.email);
const BASE = '/api/v1/admin/totp-reset-requests';
const code = { totpCode: '123456' };
const mail = sendTotpResetRequestEmail as jest.Mock;
const revoke = revokeAllSessions as jest.Mock;
const reset = resetTotp as jest.Mock;
const token = (u: { email: string; id: string }) => `Bearer ${getTestToken(u.email, u.id)}`;

async function grantAdmin(email: string): Promise<void> {
  const grantedAt = new Date(Math.floor(Date.now() / 1000) * 1000);
  await db('admin_grants').insert({
    email,
    granted_at: grantedAt,
    granted_by_a: 'SYSTEM:test',
    granted_by_b: 'SYSTEM:test',
    signature_hex: signGrant(email, grantedAt, 'SYSTEM:test', 'SYSTEM:test'),
  });
}

const post = (url: string, u: { email: string; id: string }, body: object = code) =>
  request(app).post(url).set('Authorization', token(u)).send(body);

async function openRequest(): Promise<string> {
  const res = await post(BASE, A, { targetEmail: B.email, ...code }).expect(201);
  return res.body.data.id;
}

async function resetRows(): Promise<void> {
  await db('totp_reset_requests').whereIn('target_email', emails).del();
  await db('users')
    .where({ id: B.id })
    .update({ totp_enabled: true, totp_secret: 'secret', backup_codes: JSON.stringify(['x']) });
}

const parse = (v: unknown): Record<string, unknown> =>
  typeof v === 'string' ? JSON.parse(v) : (v as Record<string, unknown>);

beforeAll(async () => {
  for (const u of all) {
    await db('email_whitelist').insert({ id: uuidv4(), email: u.email, created_at: new Date() });
    await db('users').insert({
      id: u.id,
      email: u.email,
      totp_enabled: true,
      totp_secret: 'secret',
      backup_codes: JSON.stringify(['x']),
    });
  }
  for (const u of [A, B, C, D, E]) await grantAdmin(u.email);
});

afterAll(async () => {
  await db('audit_logs')
    .whereIn('user_email', [...emails, 'system@scheduler'])
    .del();
  await db('totp_reset_requests').whereIn('target_email', emails).del();
  await db('admin_grants').whereIn('email', emails).del();
  await db('users').whereIn('email', emails).del();
  await db('email_whitelist').whereIn('email', emails).del();
});

beforeEach(async () => {
  mail.mockClear();
  revoke.mockClear();
  await resetRows();
});

const recipients = (event: string): string[] =>
  (mail.mock.calls.find((c) => c[1].event === event)?.[0] as string[] | undefined) ?? [];

describe('create', () => {
  it('creates a pending request, audits it and mails target and other admins', async () => {
    const res = await post(BASE, A, { targetEmail: B.email, ...code }).expect(201);
    expect(res.body.data).toMatchObject({
      status: 'PENDING',
      targetEmail: B.email,
      requestedBy: A.email,
    });
    const audit = await db('audit_logs')
      .where({ user_email: A.email, resource_id: res.body.data.id })
      .first();
    expect(parse(audit.diff_json)).toMatchObject({
      action: 'totp_reset_request',
      decision: 'request',
    });
    const to = recipients('requested');
    for (const u of [B, C, D, E]) expect(to).toContain(u.email);
    expect(to).not.toContain(A.email);
  });

  it('refuses self, non-admin target, target without TOTP and a second open request', async () => {
    const self = await post(BASE, A, { targetEmail: A.email, ...code }).expect(400);
    expect(self.body.error.code).toBe('USE_SELF_SERVICE');
    const plain = await post(BASE, A, { targetEmail: PLAIN.email, ...code }).expect(400);
    expect(plain.body.error.code).toBe('NOT_AN_ADMIN');
    await db('users').where({ id: B.id }).update({ totp_enabled: false });
    const none = await post(BASE, A, { targetEmail: B.email, ...code }).expect(409);
    expect(none.body.error.code).toBe('TARGET_HAS_NO_TOTP');
    await db('users').where({ id: B.id }).update({ totp_enabled: true });

    await openRequest();
    const again = await post(BASE, A, { targetEmail: B.email, ...code }).expect(409);
    expect(again.body.error.code).toBe('REQUEST_ALREADY_PENDING');
    const other = await post(BASE, D, { targetEmail: B.email, ...code }).expect(409);
    expect(other.body.error.code).toBe('REQUEST_ALREADY_PENDING');
    await post(BASE, A, { ...code }).expect(400);
  });
});

describe('approval', () => {
  it('a third admin of another site resets TOTP and ends sessions', async () => {
    const id = await openRequest();
    mail.mockClear();
    await post(`${BASE}/${id}/approve`, C).expect(200);
    const user = await db('users').where({ id: B.id }).first();
    expect(user.totp_enabled).toBeFalsy();
    expect(user.totp_secret).toBeNull();
    expect(user.backup_codes).toBeNull();
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith(B.email);
    const ops = await db('audit_logs').where({ user_email: C.email }).select('operation');
    expect(ops.map((o) => o.operation)).toEqual(expect.arrayContaining(['APPROVE', 'TOTP_SETUP']));
    expect([...recipients('approved')].sort()).toEqual([A.email, B.email].sort());
    expect((await db('totp_reset_requests').where({ id }).first()).status).toBe('APPROVED');
  });

  it('refuses the approval once the requester is no longer an active admin', async () => {
    const id = await openRequest();
    reset.mockClear();
    await db('email_whitelist').where({ email: A.email }).update({ locked_at: new Date() });
    const res = await post(`${BASE}/${id}/approve`, C);
    await db('email_whitelist').where({ email: A.email }).update({ locked_at: null });
    expect(res.status).toBe(409);
    expect(res.body.error).toEqual({
      code: 'REQUESTER_NOT_ADMIN',
      message: 'The requester is no longer an active admin.',
    });
    expect(reset).not.toHaveBeenCalled();
    const row = await db('totp_reset_requests').where({ id }).first();
    expect(row.status).toBe('PENDING');
  });

  it('still audits and mails when ending the sessions fails', async () => {
    const id = await openRequest();
    mail.mockClear();
    revoke.mockRejectedValueOnce(new Error('redis down'));
    await post(`${BASE}/${id}/approve`, C).expect(200);
    expect((await db('totp_reset_requests').where({ id }).first()).status).toBe('APPROVED');
    const user = await db('users').where({ id: B.id }).first();
    expect(user.totp_secret).toBeNull();
    const rows = await db('audit_logs').where({ user_email: C.email, resource_id: id });
    expect(rows.map((r) => r.operation)).toEqual(expect.arrayContaining(['APPROVE', 'TOTP_SETUP']));
    const setup = rows.find((r) => r.operation === 'TOTP_SETUP');
    expect(parse(setup.diff_json)).toMatchObject({ sessionsRevoked: false });
    expect([...recipients('approved')].sort()).toEqual([A.email, B.email].sort());
  });

  it('puts the request back to PENDING when the reset itself fails', async () => {
    const id = await openRequest();
    reset.mockRejectedValueOnce(new Error('db down'));
    const failed = await post(`${BASE}/${id}/approve`, C);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    expect(failed.body.error.code).toBe('OPERATION_FAILED');
    const row = await db('totp_reset_requests').where({ id }).first();
    expect(row).toMatchObject({ status: 'PENDING', decided_by: null, decided_at: null });
    expect(revoke).not.toHaveBeenCalled();
    const ops = await db('audit_logs').where({ user_email: C.email, resource_id: id });
    expect(ops.filter((o) => o.operation === 'APPROVE')).toHaveLength(0);
  });

  it('is refused for requester, target and same site', async () => {
    const id = await openRequest();
    const url = `${BASE}/${id}/approve`;
    expect((await post(url, A).expect(403)).body.error.code).toBe('SELF_APPROVE');
    expect((await post(url, B).expect(403)).body.error.code).toBe('TARGET_APPROVE');
    expect((await post(url, D).expect(403)).body.error.code).toBe('SAME_SITE');
    await post(url, PLAIN).expect(403);
    const user = await db('users').where({ id: B.id }).first();
    expect(user.totp_enabled).toBeTruthy();
    expect(user.totp_secret).toBe('secret');
    expect(revoke).not.toHaveBeenCalled();
  });

  it('first decision wins', async () => {
    const id = await openRequest();
    const [x, y] = await Promise.all([
      post(`${BASE}/${id}/approve`, C),
      post(`${BASE}/${id}/approve`, E),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    const loser = x.status === 409 ? x : y;
    expect(loser.body.error.code).toBe('NOT_PENDING');
    expect(revoke).toHaveBeenCalledTimes(1);
  });

  it('fails when the target is no longer an admin', async () => {
    const id = await openRequest();
    await db('admin_grants').where({ email: B.email }).del();
    try {
      const res = await post(`${BASE}/${id}/approve`, C).expect(400);
      expect(res.body.error.code).toBe('NOT_AN_ADMIN');
      expect((await db('totp_reset_requests').where({ id }).first()).status).toBe('PENDING');
      const user = await db('users').where({ id: B.id }).first();
      expect(user.totp_secret).toBe('secret');
      expect(revoke).not.toHaveBeenCalled();
    } finally {
      await grantAdmin(B.email);
    }
  });
});

describe('reject and cancel', () => {
  it('reject needs a comment and not the requester', async () => {
    const id = await openRequest();
    const url = `${BASE}/${id}/reject`;
    expect((await post(url, C, { ...code }).expect(400)).body.error.code).toBe('VALIDATION');
    expect((await post(url, A, { comment: 'nope', ...code }).expect(400)).body.error.code).toBe(
      'USE_CANCEL',
    );
    mail.mockClear();
    await post(url, C, { comment: 'not needed', ...code }).expect(200);
    expect((await db('totp_reset_requests').where({ id }).first()).status).toBe('REJECTED');
    const user = await db('users').where({ id: B.id }).first();
    expect(user.totp_secret).toBe('secret');
    expect([...recipients('rejected')].sort()).toEqual([A.email, B.email].sort());
  });

  it('only the requester cancels', async () => {
    const id = await openRequest();
    const url = `${BASE}/${id}/cancel`;
    expect((await post(url, C).expect(403)).body.error.code).toBe('NOT_REQUESTER');
    mail.mockClear();
    await post(url, A).expect(200);
    expect((await db('totp_reset_requests').where({ id }).first()).status).toBe('CANCELLED');
    expect([...recipients('cancelled')].sort()).toEqual([A.email, B.email].sort());
  });
});

describe('expiry', () => {
  it('cancels requests older than 7 days and keeps younger ones', async () => {
    const id = await openRequest();
    await db('totp_reset_requests')
      .where({ id })
      .update({ created_at: new Date(Date.now() - 8 * 86_400_000) });
    mail.mockClear();
    expect(await expireStaleRequests()).toBeGreaterThanOrEqual(1);
    const row = await db('totp_reset_requests').where({ id }).first();
    expect(row).toMatchObject({ status: 'CANCELLED', comment: 'expired' });
    const audit = await db('audit_logs').where({ resource_id: id, operation: 'DELETE' });
    expect(audit.some((a) => parse(a.diff_json).decision === 'expire')).toBe(true);
    expect(recipients('cancelled').length).toBeGreaterThan(0);

    const fresh = await post(BASE, A, { targetEmail: B.email, ...code }).expect(201);
    await db('totp_reset_requests')
      .where({ id: fresh.body.data.id })
      .update({ created_at: new Date(Date.now() - 6 * 86_400_000) });
    await expireStaleRequests();
    expect((await db('totp_reset_requests').where({ id: fresh.body.data.id }).first()).status).toBe(
      'PENDING',
    );
  });
});

describe('list and authorization', () => {
  it('lists pending and recently decided requests', async () => {
    const id = await openRequest();
    const res = await request(app).get(BASE).set('Authorization', token(C)).expect(200);
    expect(res.body.data.find((r: { id: string }) => r.id === id)).toMatchObject({
      targetEmail: B.email,
      status: 'PENDING',
    });
  });

  it('requires an admin session', async () => {
    await request(app).get(BASE).set('Authorization', token(PLAIN)).expect(403);
    await request(app).get(BASE).expect(401);
    await request(app).post(BASE).send({ targetEmail: B.email }).expect(401);
  });
});

describe('anomaly flags and unique key', () => {
  it('flags approvals as warning and requests as info', async () => {
    const id = await openRequest();
    await post(`${BASE}/${id}/approve`, C).expect(200);
    const rows = await db('audit_logs').where({ resource_id: id });
    const flags = computeAnomalyFlags(rows);
    const bySeverity = (decision: string) => {
      const row = rows.find((r) => parse(r.diff_json).decision === decision);
      return flags.get(row.id)?.find((f) => f.code === 'ADMIN_CHANGE')?.severity;
    };
    expect(bySeverity('approve')).toBe('warning');
    expect(bySeverity('request')).toBe('info');
  });

  it('rejects a second PENDING row for the same target', async () => {
    await openRequest();
    await expect(
      db('totp_reset_requests').insert({
        id: uuidv4(),
        target_email: B.email,
        requested_by: D.email,
        status: 'PENDING',
        created_at: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
  });
});
