/**
 * adminGrants.ts – RS256 sign/verify helpers for admin_grants rows,
 * plus the canonical verified-admin lookups (single source of truth).
 * Private key from ADMIN_GRANT_PRIVATE_KEY_BASE64 (or fallback to JWT private key).
 * Public key from ADMIN_GRANT_PUBLIC_KEY_BASE64 (or fallback to JWT public key).
 * A "verified" admin holds a validly signed grant; an "active" one is verified, whitelisted and
 * not locked. Addresses are compared exactly after trim and lower-casing.
 * Dependencies: crypto, knex (types), db/connection
 */
import crypto from 'crypto';
import type { Knex } from 'knex';
import { db } from '../db/connection';

function decodeBase64Pem(envName: string, fallbackEnvName: string): string {
  const b64 = process.env[envName] ?? process.env[fallbackEnvName];
  if (!b64) throw new Error(`${envName} or ${fallbackEnvName} required`);
  return Buffer.from(b64, 'base64').toString('utf8');
}

const PRIVATE_KEY_PEM = decodeBase64Pem('ADMIN_GRANT_PRIVATE_KEY_BASE64', 'JWT_PRIVATE_KEY_BASE64');
const PUBLIC_KEY_PEM = decodeBase64Pem('ADMIN_GRANT_PUBLIC_KEY_BASE64', 'JWT_PUBLIC_KEY_BASE64');

export interface AdminGrant {
  email: string;
  granted_at: Date | string;
  granted_by_a: string;
  granted_by_b: string;
  signature_hex: string;
}

export function canonicalMessage(
  email: string,
  grantedAt: Date | string,
  grantedByA: string,
  grantedByB: string,
): string {
  const iso =
    typeof grantedAt === 'string' ? new Date(grantedAt).toISOString() : grantedAt.toISOString();
  return `${email.toLowerCase()}|${iso}|${grantedByA.toLowerCase()}|${grantedByB.toLowerCase()}`;
}

export function signGrant(
  email: string,
  grantedAt: Date,
  grantedByA: string,
  grantedByB: string,
): string {
  const msg = canonicalMessage(email, grantedAt, grantedByA, grantedByB);
  const sig = crypto.sign('sha256', Buffer.from(msg, 'utf8'), PRIVATE_KEY_PEM);
  return sig.toString('hex');
}

export function verifyGrant(
  grant: Pick<
    AdminGrant,
    'email' | 'granted_at' | 'granted_by_a' | 'granted_by_b' | 'signature_hex'
  >,
): boolean {
  try {
    const msg = canonicalMessage(
      grant.email,
      grant.granted_at,
      grant.granted_by_a,
      grant.granted_by_b,
    );
    return crypto.verify(
      'sha256',
      Buffer.from(msg, 'utf8'),
      PUBLIC_KEY_PEM,
      Buffer.from(grant.signature_hex, 'hex'),
    );
  } catch {
    return false;
  }
}

const normalise = (email: string): string => email.toLowerCase().trim();

/**
 * The normalised addresses among the given ones that hold a verified grant. The database
 * collation ignores accents, so every match is compared again here.
 */
async function verifiedAmong(emails: string[], conn: Knex): Promise<string[]> {
  const wanted = new Set(emails.map(normalise));
  if (wanted.size === 0) return [];
  const grants: AdminGrant[] = await conn('admin_grants').whereIn('email', [...wanted]);
  return grants
    .filter((g) => wanted.has(normalise(g.email)) && verifyGrant(g))
    .map((g) => normalise(g.email));
}

export async function isVerifiedAdminEmail(email: string): Promise<boolean> {
  return (await verifiedAmong([email], db)).length > 0;
}

/**
 * The normalised addresses among the given ones that belong to an active admin: verified grant
 * and a whitelist row that is not locked. Pass the transaction to read inside it.
 */
export async function activeAdminEmails(emails: string[], conn: Knex = db): Promise<Set<string>> {
  const verified = await verifiedAmong(emails, conn);
  if (verified.length === 0) return new Set();
  const unlocked: string[] = await conn('email_whitelist')
    .whereIn('email', verified)
    .whereNull('locked_at')
    .pluck('email');
  const usable = new Set(unlocked.map(normalise));
  return new Set(verified.filter((e) => usable.has(e)));
}

export async function isActiveAdminEmail(email: string, conn: Knex = db): Promise<boolean> {
  return (await activeAdminEmails([email], conn)).has(normalise(email));
}

/** Answer of a four-eyes approval whose requester is no longer an active admin (HTTP 409). */
export const REQUESTER_NOT_ADMIN = 'REQUESTER_NOT_ADMIN';
export const REQUESTER_NOT_ADMIN_MESSAGE = 'The requester is no longer an active admin.';

export async function listVerifiedAdminEmails(): Promise<string[]> {
  const grants = await db('admin_grants');
  return grants.filter(verifyGrant).map((g: AdminGrant) => g.email);
}

/** Verified admin e-mails (lower-cased, de-duplicated) without the given addresses. */
export async function adminsExcept(...emails: string[]): Promise<string[]> {
  const skip = new Set(emails.map((e) => e.toLowerCase().trim()));
  const all = (await listVerifiedAdminEmails()).map((e) => e.toLowerCase().trim());
  return [...new Set(all)].filter((e) => !skip.has(e));
}
