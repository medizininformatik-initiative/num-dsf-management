/**
 * contact-verification.service.ts – e-mail verification of site contacts
 * Dependencies: crypto, redis.service, db, audit.service, notification.service, lib/logger
 *
 * Redis keys (prefix contactverify:):
 *   contactverify:{sha256(token)}    – JSON {contactId, email}, TTL 7 days
 *   contactverify:contact:{id}       – hash of the contact's current token; a new
 *                                      token deletes the previous one
 * Only the SHA-256 hash of a token is stored. Confirming consumes the token
 * (GETDEL), so a link works once. The confirm path is public: every failure
 * answers the same generic TOKEN_INVALID_OR_EXPIRED.
 */
import crypto from 'crypto';
import { db } from '../db/connection';
import { logger } from '../lib/logger';
import { redis } from './redis.service';
import { writeAuditLog } from './audit.service';
import { sendContactVerificationEmail } from './notification.service';

export const CONTACT_VERIFY_TTL_SEC = 7 * 24 * 60 * 60;
const KEY = 'contactverify:';
const contactKey = (contactId: string) => `${KEY}contact:${contactId}`;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

const normalize = (email: string) => email.trim().toLowerCase();

/** New token for the contact; any earlier token of that contact stops working. */
export async function issueContactToken(contactId: string, email: string): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = hashToken(token);
  const previous = await redis.get(contactKey(contactId));
  if (previous) await redis.del(`${KEY}${previous}`);
  await redis.setex(`${KEY}${hash}`, CONTACT_VERIFY_TTL_SEC, JSON.stringify({ contactId, email }));
  await redis.setex(contactKey(contactId), CONTACT_VERIFY_TTL_SEC, hash);
  return token;
}

/**
 * Issue a token and mail the link to the contact address. With `strict` the mail
 * is awaited and a failure is thrown (MAIL_SEND_FAILED); otherwise the mail goes
 * out in the background, so a slow SMTP relay never holds up saving the contact,
 * and a failure is logged without the address.
 */
export async function sendContactVerification(
  contact: { id: string; email: string },
  org: { name: string; identifier: string },
  opts: { strict?: boolean } = {},
): Promise<void> {
  const fail = (err: unknown): void => {
    logger.error(
      { contactId: contact.id, code: (err as { code?: string }).code },
      'contact verification mail failed',
    );
    if (opts.strict) throw new Error('MAIL_SEND_FAILED');
  };
  try {
    const token = await issueContactToken(contact.id, contact.email);
    const base = process.env.FRONTEND_URL || 'http://localhost:5173';
    const sending = sendContactVerificationEmail(contact.email, {
      orgName: org.name,
      orgIdentifier: org.identifier,
      verifyUrl: `${base}/verify-contact?token=${token}`,
    });
    if (opts.strict) await sending;
    else sending.catch(fail);
  } catch (err) {
    fail(err);
  }
}

/**
 * Confirm a token: marks the contact's e-mail as validated. Throws
 * TOKEN_INVALID_OR_EXPIRED for an unknown, expired or used token, a deleted
 * contact, or an address changed since the token was issued.
 */
export async function confirmContactVerification(
  token: string,
  ipAddress: string,
): Promise<{ organizationName: string }> {
  const hash = hashToken(token);
  const raw = await redis.getdel(`${KEY}${hash}`);
  if (!raw) throw new Error('TOKEN_INVALID_OR_EXPIRED');
  const { contactId, email } = JSON.parse(raw) as {
    contactId: string;
    email: string;
  };
  if ((await redis.get(contactKey(contactId))) === hash) await redis.del(contactKey(contactId));

  const contact = await db('contacts').where({ id: contactId }).first();
  if (!contact || normalize(contact.email) !== normalize(email)) {
    throw new Error('TOKEN_INVALID_OR_EXPIRED');
  }
  const org = await db('organizations').where({ identifier: contact.organization_id }).first();
  await db('contacts')
    .where({ id: contactId })
    .update({ email_validated: 1, updated_at: new Date() });
  await writeAuditLog({
    userEmail: 'contact-verification',
    instanceId: org?.instance_id,
    resourceType: 'CONTACT',
    resourceId: contactId,
    operation: 'UPDATE',
    diffJson: { after: { email_validated: true } },
    ipAddress,
  });
  return { organizationName: org?.name ?? contact.organization_id };
}
