/**
 * admin-secondary-email.service.ts – an admin's optional receive-only second e-mail address.
 * The address is stored lower-case and unverified; a 6-digit code (SHA-256 in Redis under
 * secondary-email:<admin>, TTL 15 min, 5 attempts) sent to it proves ownership. Only a verified
 * address receives the admin's mails (see lib/secondaryRecipients); it never signs in.
 * Every change mails the primary address and is audited (with the address, never the code).
 * Dependencies: crypto, db/connection, redis.service, notification.service, audit.service,
 * lib/logger
 */
import crypto from 'crypto';
import { db } from '../db/connection';
import { redis } from './redis.service';
import { sendSecondaryEmailCodeEmail, sendSecondaryEmailNoticeEmail } from './notification.service';
import { writeAuditLog } from './audit.service';
import { logger } from '../lib/logger';

export const SECONDARY_CODE_TTL_SEC = 900;
export const SECONDARY_MAX_ATTEMPTS = 5;

export type SecondaryEmailErrorCode =
  | 'SECONDARY_EMAIL_INVALID'
  | 'SECONDARY_EMAIL_TAKEN'
  | 'CODE_EXPIRED';

export class SecondaryEmailError extends Error {
  constructor(
    readonly code: SecondaryEmailErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SecondaryEmailError';
  }
}

interface Ctx {
  ip: string;
}

const norm = (email: string): string => email.toLowerCase().trim();
const codeKey = (admin: string): string => `secondary-email:${admin}`;
const attemptsKey = (admin: string): string => `secondary-email:attempts:${admin}`;
const hashCode = (code: string): string => crypto.createHash('sha256').update(code).digest('hex');

function audit(admin: string, action: string, secondary: string, ctx: Ctx): void {
  writeAuditLog({
    userEmail: admin,
    resourceType: 'AUTH',
    operation: action === 'secondary_email_removed' ? 'DELETE' : 'UPDATE',
    // The address is recorded so a hijacked session adding a mailbox is traceable; never the code.
    diffJson: { action, secondary_email: secondary },
    ipAddress: ctx.ip || 'unknown',
  }).catch(() => {});
}

function notifyPrimary(
  primary: string,
  event: 'REQUESTED' | 'ADDED' | 'REMOVED',
  address: string,
): void {
  // Fixed text only: transport errors can echo the recipient address.
  sendSecondaryEmailNoticeEmail(primary, event, address).catch(() =>
    logger.error('[SecondaryEmail] Notice mail failed'),
  );
}

export async function getSecondaryEmail(
  adminEmail: string,
): Promise<{ secondaryEmail: string; verified: boolean } | null> {
  const row = await db('admin_secondary_emails')
    .where({ email: norm(adminEmail) })
    .first('secondary_email', 'verified_at');
  if (!row) return null;
  return { secondaryEmail: row.secondary_email, verified: row.verified_at != null };
}

async function assertAvailable(admin: string, secondary: string): Promise<void> {
  if (secondary === admin) {
    throw new SecondaryEmailError(
      'SECONDARY_EMAIL_INVALID',
      'The second address must differ from the main address',
    );
  }
  const takenAsLogin = await db('email_whitelist')
    .whereRaw('LOWER(email) = ?', [secondary])
    .first('id');
  const takenAsSecondary = await db('admin_secondary_emails')
    .where({ secondary_email: secondary })
    .whereNot({ email: admin })
    .first('email');
  if (takenAsLogin || takenAsSecondary) {
    throw new SecondaryEmailError('SECONDARY_EMAIL_TAKEN', 'This address is already in use');
  }
}

/** Stores the address unverified and mails a fresh code to it (also used to resend). */
export async function requestSecondaryEmail(
  adminEmail: string,
  secondaryEmail: string,
  ctx: Ctx,
): Promise<void> {
  const admin = norm(adminEmail);
  const secondary = norm(secondaryEmail);
  await assertAvailable(admin, secondary);

  // Drop any pending code first: if a later step fails, an older code must not verify this address.
  await redis.del(codeKey(admin), attemptsKey(admin));

  const existing = await db('admin_secondary_emails')
    .where({ email: admin })
    .first('secondary_email');
  try {
    await db('admin_secondary_emails')
      .insert({ email: admin, secondary_email: secondary, verified_at: null })
      .onConflict('email')
      .merge({
        secondary_email: secondary,
        // Resending to the same address keeps a verified address verified until the new code is used.
        ...(existing?.secondary_email === secondary ? {} : { verified_at: null }),
      });
  } catch (err) {
    if ((err as { code?: string }).code === 'ER_DUP_ENTRY') {
      throw new SecondaryEmailError('SECONDARY_EMAIL_TAKEN', 'This address is already in use');
    }
    throw err;
  }

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await redis.setex(codeKey(admin), SECONDARY_CODE_TTL_SEC, hashCode(code));
  await sendSecondaryEmailCodeEmail(secondary, code);
  audit(admin, 'secondary_email_requested', secondary, ctx);
  notifyPrimary(admin, 'REQUESTED', secondary);
}

/**
 * True when the code was right (address now verified). False for a wrong code. Throws CODE_EXPIRED
 * when no code is pending or the 5th wrong attempt used it up.
 */
export async function verifySecondaryEmail(
  adminEmail: string,
  code: string,
  ctx: Ctx,
): Promise<boolean> {
  const admin = norm(adminEmail);
  const stored = await redis.get(codeKey(admin));
  const row = await db('admin_secondary_emails').where({ email: admin }).first('secondary_email');
  if (!stored || !row) {
    throw new SecondaryEmailError('CODE_EXPIRED', 'The code has expired');
  }
  const given = Buffer.from(hashCode(code.trim()), 'hex');
  const valid = crypto.timingSafeEqual(Buffer.from(stored, 'hex'), given);
  if (!valid) {
    const attempts = await redis.incr(attemptsKey(admin));
    if (attempts === 1) await redis.expire(attemptsKey(admin), SECONDARY_CODE_TTL_SEC);
    if (attempts >= SECONDARY_MAX_ATTEMPTS) {
      await redis.del(codeKey(admin), attemptsKey(admin));
      throw new SecondaryEmailError('CODE_EXPIRED', 'Too many wrong codes');
    }
    return false;
  }
  await redis.del(codeKey(admin), attemptsKey(admin));
  await db('admin_secondary_emails')
    .where({ email: admin })
    .update({ verified_at: db.fn.now(3) });
  audit(admin, 'secondary_email_verified', row.secondary_email, ctx);
  notifyPrimary(admin, 'ADDED', row.secondary_email);
  return true;
}

export async function removeSecondaryEmail(adminEmail: string, ctx: Ctx): Promise<void> {
  const admin = norm(adminEmail);
  const row = await db('admin_secondary_emails').where({ email: admin }).first('secondary_email');
  if (!row) return;
  await db('admin_secondary_emails').where({ email: admin }).del();
  await redis.del(codeKey(admin), attemptsKey(admin));
  audit(admin, 'secondary_email_removed', row.secondary_email, ctx);
  notifyPrimary(admin, 'REMOVED', row.secondary_email);
}

/** Drops the row and pending code of an address that is no longer an admin (no mail, no audit). */
export async function deleteSecondaryEmail(adminEmail: string): Promise<void> {
  const admin = norm(adminEmail);
  await db('admin_secondary_emails').where({ email: admin }).del();
  await redis.del(codeKey(admin), attemptsKey(admin));
}
