/**
 * auth-locked-session.test.ts – In OTP mode a locked account cannot use a running access token:
 * requireAuth answers 401 while the account's whitelist row is locked, and refuses as well when
 * the lock state cannot be read.
 * Dependencies: supertest, app, db, helpers/auth
 */
import request from 'supertest';
import { v4 as uuidv4 } from 'uuid';
import type { Request, Response } from 'express';
import { app } from '../app';
import * as connection from '../db/connection';
import { requireAuth } from '../middleware/auth.middleware';
import { getTestToken } from './helpers/auth';

const { db } = connection;
const userId = uuidv4();
const email = `locked-session-${Date.now().toString(36)}@example.de`;
const me = () =>
  request(app)
    .get('/api/v1/instances')
    .set({ Authorization: `Bearer ${getTestToken(email, userId)}` });
const lock = (locked_at: Date | null) =>
  db('email_whitelist').where({ email }).update({ locked_at });

beforeAll(async () => {
  await db('email_whitelist').insert({ id: uuidv4(), email, created_at: new Date() });
  await db('users').insert({ id: userId, email, totp_enabled: true, created_at: new Date() });
});

afterAll(async () => {
  await db('audit_logs').where({ user_email: email }).del();
  await db('users').where({ id: userId }).del();
  await db('email_whitelist').where({ email }).del();
});

describe('a running access token of a locked account', () => {
  it('is refused while the account is locked and accepted once unlocked', async () => {
    expect((await me()).status).toBe(200);

    await lock(new Date());
    const refused = await me();
    expect(refused.status).toBe(401);
    expect(refused.body.error.code).toBe('UNAUTHORIZED');

    await lock(null);
    expect((await me()).status).toBe(200);
  });

  it('is refused when the lock state cannot be read', async () => {
    const spy = jest.spyOn(connection, 'db').mockImplementation(() => {
      throw new Error('database down');
    });
    const status = jest.fn().mockReturnThis();
    const next = jest.fn();
    const req = {
      headers: { authorization: `Bearer ${getTestToken(email, userId)}` },
    } as Request;

    await requireAuth(req, { status, json: jest.fn() } as unknown as Response, next);
    spy.mockRestore();

    expect(status).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
  });
});
